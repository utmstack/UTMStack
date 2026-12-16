package system

import (
	"fmt"
	"math"
)

// Observation is what was seen of one service over a stretch of time.
type Observation struct {
	PeakMB      int // highest memory in use
	LimitMB     int // limit it was running with
	OOMKills    int // times the kernel killed it for going over the limit
	HighSamples int // consecutive samples at or over the pressure threshold at the end of the window
}

const (
	// pressureSamples is how many samples in a row must be over the threshold before it counts.
	pressureSamples = 3
	// headroom is what a service is given over the peak it was seen using.
	headroom = 1.3
	// oomGrowth is the least a service that was killed is given on top of its current limit.
	oomGrowth = 1.25
)

// PressureThreshold is the share of its limit at which a service counts as short of memory. ClickHouse
// holds its caches and merge buffers on purpose, so it is judged later than the others.
func PressureThreshold(service string) float64 {
	if service == "clickhouse" {
		return 0.88
	}
	return 0.92
}

// RaiseFloors returns the memory floors with the services that are short of memory raised, and why.
// A floor is the least a service is given when memory is balanced, so raising one takes memory from
// the services that have room. Nothing changes for a service that is not killed and has not stayed
// over its threshold.
func RaiseFloors(floors map[string]int, services []ServiceConfig, assigned map[string]*ServiceConfig, obs map[string]Observation) (map[string]int, []string) {
	out := make(map[string]int, len(floors))
	for k, v := range floors {
		out[k] = v
	}

	var reasons []string
	for _, svc := range services {
		o, ok := obs[svc.Name]
		cur := assigned[svc.Name]
		if !ok || cur == nil {
			continue
		}

		var needed float64
		var why string
		switch {
		case o.OOMKills > 0:
			needed = math.Max(float64(cur.AssignedMemory)*oomGrowth, float64(o.PeakMB)*headroom)
			why = fmt.Sprintf("killed %d time(s) for going over %dMB", o.OOMKills, cur.AssignedMemory)
		case o.HighSamples >= pressureSamples:
			needed = float64(o.PeakMB) * headroom
			why = fmt.Sprintf("stayed at %dMB of its %dMB", o.PeakMB, cur.AssignedMemory)
		default:
			continue
		}

		want := int(math.Ceil(needed))
		if svc.MaxMemory != 0 && want > svc.MaxMemory {
			want = svc.MaxMemory
		}

		floor := svc.MinMemory
		if f, ok := out[svc.Name]; ok && f > floor {
			floor = f
		}
		if want <= floor || want <= cur.AssignedMemory {
			continue
		}

		out[svc.Name] = want
		reasons = append(reasons, fmt.Sprintf("%s %s: floor %dMB -> %dMB", svc.Name, why, floor, want))
	}

	return out, reasons
}

// ApplyFloors returns the services with each MinMemory raised to its floor.
func ApplyFloors(services []ServiceConfig, floors map[string]int) []ServiceConfig {
	out := make([]ServiceConfig, len(services))
	copy(out, services)
	for i := range out {
		if f, ok := floors[out[i].Name]; ok && f > out[i].MinMemory {
			out[i].MinMemory = f
		}
	}
	return out
}

// HostMemoryChanged reports whether the memory of the host no longer matches what was balanced: the
// allocation covers the whole of it (less what the system keeps), so a difference of more than a tenth
// means the machine was resized.
func HostMemoryChanged(assigned map[string]*ServiceConfig, totalSystemMemory int) bool {
	sum := 0
	for _, s := range assigned {
		if s != nil {
			sum += s.AssignedMemory
		}
	}
	balanced := sum + SYSTEM_RESERVED_MEMORY
	diff := totalSystemMemory - balanced
	if diff < 0 {
		diff = -diff
	}
	return float64(diff) > float64(totalSystemMemory)*0.10
}
