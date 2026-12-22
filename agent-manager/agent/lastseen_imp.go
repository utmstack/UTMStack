package agent

import (
	"io"
	"strconv"
	"sync"
	"time"

	"github.com/threatwinds/go-sdk/catcher"
	"github.com/utmstack/UTMStack/agent-manager/database"
	"github.com/utmstack/UTMStack/agent-manager/models"
	"github.com/utmstack/UTMStack/agent-manager/utils"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
)

var (
	LastSeenServ    *LastSeenService
	lastSeenOnce    sync.Once
	LastSeenChannel chan models.LastSeen
)

type LastSeenService struct {
	UnimplementedPingServiceServer

	CacheAgentLastSeen          map[uint]models.LastSeen
	CacheAgentLastSeenMutex     sync.Mutex
	CacheCollectorLastSeen      map[uint]models.LastSeen
	CacheCollectorLastSeenMutex sync.Mutex

	DBConnection *database.DB
}

func InitLastSeenService() *LastSeenService {
	lastSeenOnce.Do(func() {
		LastSeenServ = &LastSeenService{
			CacheAgentLastSeen:     make(map[uint]models.LastSeen),
			CacheCollectorLastSeen: make(map[uint]models.LastSeen),
			DBConnection:           database.GetDB(),
		}
		LastSeenChannel = make(chan models.LastSeen, 1000)
		LastSeenServ.InitPingSync()
		go LastSeenServ.StartDatasourceSync()
	})
	return LastSeenServ
}

func (s *LastSeenService) InitPingSync() {
	pings := []models.LastSeen{}
	go s.processPings()
	for {
		_, err := s.DBConnection.GetAll(&pings, "")
		if err != nil {
			catcher.Error("failed to get LastSeen items", err, map[string]any{"process": "agent-manager"})
			time.Sleep(5 * time.Second)
			continue
		}
		break
	}

	for _, ping := range pings {
		LastSeenChannel <- ping
	}

	go s.flushLastSeenToDB()
}

func (s *LastSeenService) processPings() {
	for ping := range LastSeenChannel {
		if ping.ConnectorType == "agent" {
			s.CacheAgentLastSeenMutex.Lock()
			s.CacheAgentLastSeen[ping.ConnectorID] = ping
			s.CacheAgentLastSeenMutex.Unlock()
		} else if ping.ConnectorType == "collector" {
			s.CacheCollectorLastSeenMutex.Lock()
			s.CacheCollectorLastSeen[ping.ConnectorID] = ping
			s.CacheCollectorLastSeenMutex.Unlock()
		}
	}

	catcher.Info("processPings goroutine ended", map[string]any{"process": "agent-manager"})
}

func (s *LastSeenService) flushLastSeenToDB() {
	ticker := time.NewTicker(30 * time.Second)
	for range ticker.C {

		pings := []models.LastSeen{}

		// Agent cache access
		s.CacheAgentLastSeenMutex.Lock()
		agentPings := make([]models.LastSeen, 0, len(s.CacheAgentLastSeen))
		for _, lastSeen := range s.CacheAgentLastSeen {
			agentPings = append(agentPings, lastSeen)
		}
		s.CacheAgentLastSeenMutex.Unlock()
		pings = append(pings, agentPings...)

		// Collector cache access
		s.CacheCollectorLastSeenMutex.Lock()
		collectorPings := make([]models.LastSeen, 0, len(s.CacheCollectorLastSeen))
		for _, lastSeen := range s.CacheCollectorLastSeen {
			collectorPings = append(collectorPings, lastSeen)
		}
		s.CacheCollectorLastSeenMutex.Unlock()
		pings = append(pings, collectorPings...)

		// Database operations
		dbOpsCount := len(pings)

		if dbOpsCount == 0 {
			continue
		}

		// Use parallel individual upserts for better performance
		const maxWorkers = 10
		workers := dbOpsCount
		if workers > maxWorkers {
			workers = maxWorkers
		}

		pingChan := make(chan models.LastSeen, dbOpsCount)
		errorChan := make(chan error, dbOpsCount)
		var wg sync.WaitGroup

		// Start workers
		for i := 0; i < workers; i++ {
			wg.Add(1)
			go func() {
				defer wg.Done()
				for ping := range pingChan {
					err := s.DBConnection.Upsert(&ping, "connector_id = ?", nil, ping.ConnectorID)
					if err != nil {
						catcher.Error("failed to save LastSeen item for connector", err, map[string]any{"connector_id": ping.ConnectorID, "process": "agent-manager"})
						select {
						case errorChan <- err:
						default:
						}
					}
				}
			}()
		}

		// Send pings to workers
		for _, ping := range pings {
			pingChan <- ping
		}
		close(pingChan)

		// Wait for all workers to complete
		wg.Wait()
		close(errorChan)

		// Count errors
		totalErrors := 0
		for range errorChan {
			totalErrors++
		}
	}
}

func (s *LastSeenService) Ping(stream PingService_PingServer) error {
	id, _, typ, err := utils.GetItemsFromContext(stream.Context())
	if err != nil {
		return err
	}
	idInt, err := strconv.Atoi(id)
	if err != nil {
		return status.Error(codes.InvalidArgument, "invalid id")
	}

	for {
		_, err := stream.Recv()
		if err == io.EOF {
			return nil
		}
		if err != nil {
			return status.Error(codes.Internal, err.Error())
		}

		LastSeenChannel <- models.LastSeen{
			ConnectorID:   uint(idInt),
			ConnectorType: typ,
			LastPing:      time.Now(),
		}
	}
}

func (s *LastSeenService) GetLastSeenStatus(id uint, typ string) (Status, string, error) {
	lastSeen := models.LastSeen{}
	ok := false
	switch typ {
	case "agent":
		s.CacheAgentLastSeenMutex.Lock()
		lastSeen, ok = s.CacheAgentLastSeen[id]
		s.CacheAgentLastSeenMutex.Unlock()
	case "collector":
		s.CacheCollectorLastSeenMutex.Lock()
		lastSeen, ok = s.CacheCollectorLastSeen[id]
		s.CacheCollectorLastSeenMutex.Unlock()
	default:
		return Status_OFFLINE, "", status.Error(codes.InvalidArgument, "invalid type")
	}

	// No entry means it never pinged since it was registered (agents that predate the last_seens table,
	// or ones that never connected): offline, with nothing to show. It is not an error, and treating it as
	// one logged a line per such connector on every listing.
	if !ok {
		return Status_OFFLINE, "", nil
	}

	lastPing := lastSeen.LastPing.Format("2006-01-02 15:04:05")
	duration := time.Since(lastSeen.LastPing)
	if duration > time.Minute {
		return Status_OFFLINE, lastPing, nil
	}
	return Status_ONLINE, lastPing, nil
}
