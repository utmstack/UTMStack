package usecase

import (
	"context"
	"sync"
	"time"

	"github.com/threatwinds/go-sdk/catcher"

	ep_connectors "github.com/utmstack/utmstack/backend/modules/eventprocessing/connectors"
	ep_dto "github.com/utmstack/utmstack/backend/modules/eventprocessing/dto"
	"github.com/utmstack/utmstack/backend/modules/integrations/connectors"
	"github.com/utmstack/utmstack/backend/pkg/authz"
	"github.com/utmstack/utmstack/backend/pkg/joblease"
	"github.com/utmstack/utmstack/backend/pkg/tenancy"
)

const (
	shippedInterval = 10 * time.Minute

	shippedLeaseName = "integrations.shipped-content"

	shippedPageSize = 10000
)

type ShippedScope struct {
	Rules     int
	Pipelines int
}

type ShippedCounts struct {
	System  ShippedScope
	Tenants map[string]ShippedScope
}

func (c *ShippedCounts) bump(tenant string, rules, pipelines int) {
	if tenant == "" {
		c.System.Rules += rules
		c.System.Pipelines += pipelines
		return
	}
	if c.Tenants == nil {
		c.Tenants = make(map[string]ShippedScope)
	}
	s := c.Tenants[tenant]
	s.Rules += rules
	s.Pipelines += pipelines
	c.Tenants[tenant] = s
}

func countEntry(count map[string]*ShippedCounts, dataType string) *ShippedCounts {
	c, ok := count[dataType]
	if !ok {
		c = &ShippedCounts{}
		count[dataType] = c
	}
	return c
}

func typeOf(s ShippedScope) string {
	if s.Rules > 0 && s.Pipelines > 0 {
		return "advanced"
	}
	return "basic"
}

type ShippedContentJob struct {
	rules     ep_connectors.CorrelationRuleUsecase
	pipelines ep_connectors.PipelineUsecase
	repo      connectors.IntegrationRepository
	leases    *joblease.Leases
	tenantIDs func(ctx context.Context) ([]string, error)

	mu    sync.RWMutex
	count map[string]*ShippedCounts
}

func NewShippedContentJob(rules ep_connectors.CorrelationRuleUsecase, pipelines ep_connectors.PipelineUsecase, repo connectors.IntegrationRepository, leases *joblease.Leases, tenantIDs func(ctx context.Context) ([]string, error)) *ShippedContentJob {
	return &ShippedContentJob{
		rules:     rules,
		pipelines: pipelines,
		repo:      repo,
		leases:    leases,
		tenantIDs: tenantIDs,
		count:     make(map[string]*ShippedCounts),
	}
}

func (j *ShippedContentJob) GetShippedContent() map[string]ShippedCounts {
	j.mu.RLock()
	defer j.mu.RUnlock()
	out := make(map[string]ShippedCounts, len(j.count))
	for k, v := range j.count {
		c := ShippedCounts{System: v.System}
		if v.Tenants != nil {
			c.Tenants = make(map[string]ShippedScope, len(v.Tenants))
			for t, s := range v.Tenants {
				c.Tenants[t] = s
			}
		}
		out[k] = c
	}
	return out
}

func (j *ShippedContentJob) Start(ctx context.Context) {
	ticker := time.NewTicker(shippedInterval)
	defer ticker.Stop()

	j.runLogged(ctx)

	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			j.runLogged(ctx)
		}
	}
}

func (j *ShippedContentJob) runLogged(ctx context.Context) {
	if j.leases != nil {
		mine, err := j.leases.Acquire(ctx, shippedLeaseName, shippedInterval)
		if err != nil {
			_ = catcher.Error("integrations: could not take the shipped-content lease", err, nil)
			return
		}
		if !mine {
			return
		}
	}

	if err := j.Run(ctx); err != nil {
		_ = catcher.Error("integrations: shipped-content pass failed", err, nil)
	}
}

func (j *ShippedContentJob) Run(ctx context.Context) error {
	count := make(map[string]*ShippedCounts)

	if err := j.accumulate(count, ctx, true, ""); err != nil {
		return err
	}

	if j.tenantIDs != nil {
		ids, err := j.tenantIDs(ctx)
		if err != nil {
			return err
		}
		for _, id := range ids {
			if err := j.accumulate(count, authz.WithTenantID(ctx, id), false, id); err != nil {
				return err
			}
		}
	}

	j.mu.Lock()
	j.count = count
	j.mu.Unlock()

	items, err := j.repo.DataTypes(tenancy.WithAllTenants(ctx))
	if err != nil {
		return err
	}
	for _, i := range items {
		if i.DataType == "" {
			continue
		}
		c := count[i.DataType]
		if i.SystemOwner {
			sys := ShippedScope{}
			if c != nil {
				sys = c.System
			}
			if err := j.repo.UpdateSystemTypeByDataType(ctx, i.DataType, typeOf(sys)); err != nil {
				return err
			}
			continue
		}
		tenantID := i.TenantID.String()
		merged := ShippedScope{}
		if c != nil {
			merged = c.System
			merged.Rules += c.Tenants[tenantID].Rules
			merged.Pipelines += c.Tenants[tenantID].Pipelines
		}
		if err := j.repo.UpdateTenantTypeByDataType(authz.WithTenantID(ctx, tenantID), i.DataType, typeOf(merged)); err != nil {
			return err
		}
	}
	return nil
}

func (j *ShippedContentJob) accumulate(count map[string]*ShippedCounts, ctx context.Context, system bool, tenant string) error {
	rules, err := j.rules.List(ctx, ep_dto.CorrelationRuleFilters{SystemOwner: boolPtr(system), Size: shippedPageSize})
	if err != nil {
		return err
	}
	for _, r := range rules.Items {
		for _, dt := range r.DataTypes {
			countEntry(count, dt.DataType).bump(tenant, 1, 0)
		}
	}

	pipelines, err := j.pipelines.List(ctx, ep_dto.PipelineFilters{SystemEq: boolPtr(system), Size: shippedPageSize})
	if err != nil {
		return err
	}
	for _, p := range pipelines.Items {
		for _, dt := range p.DataTypes {
			countEntry(count, dt).bump(tenant, 0, 1)
		}
	}
	return nil
}

func boolPtr(b bool) *bool { return &b }
