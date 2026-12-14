package integrations

import (
	"context"

	"github.com/threatwinds/go-sdk/catcher"
	"gorm.io/gorm"

	ds_connectors "github.com/utmstack/utmstack/backend/modules/datasources/connectors"
	ep_connectors "github.com/utmstack/utmstack/backend/modules/eventprocessing/connectors"
	"github.com/utmstack/utmstack/backend/modules/integrations/connectors"
	"github.com/utmstack/utmstack/backend/modules/integrations/repository"
	"github.com/utmstack/utmstack/backend/modules/integrations/usecase"
	"github.com/utmstack/utmstack/backend/modules/integrations/verifier"
	"github.com/utmstack/utmstack/backend/pkg/agentmanager"
	"github.com/utmstack/utmstack/backend/pkg/joblease"
)

type Module struct {
	db           *gorm.DB
	groups       *usecase.ConfigGroupUsecase
	integrations connectors.IntegrationUsecase
	collectors   connectors.CollectorUsecase
	shipped      *usecase.ShippedContentJob
}

func NewModule(
	db *gorm.DB,
	cipher connectors.Cipher,
	store connectors.ConfigRepository,
	datasources ds_connectors.DatasourceUsecase,
	agentClient *agentmanager.AgentManagerClient,
	rulesUsecase ep_connectors.CorrelationRuleUsecase,
	pipelineUsecase ep_connectors.PipelineUsecase,
	leases *joblease.Leases,
	tenantIDs func(ctx context.Context) ([]string, error),
) *Module {
	schema := repository.NewCodeSchemaProvider() // field schema lives in code
	verif := verifier.NewBackendVerifier()

	integrationRepo := repository.NewIntegrationRepository(db)

	var collectorClient connectors.AgentManagerCollectorClient
	if agentClient != nil {
		collectorClient = agentClient
	}

	return &Module{
		db:           db,
		groups:       usecase.NewConfigGroupUsecase(store, schema, verif, cipher, integrationRepo, datasources),
		integrations: usecase.NewIntegrationUsecase(integrationRepo, store),
		collectors:   usecase.NewCollectorUsecase(collectorClient),
		shipped:      usecase.NewShippedContentJob(rulesUsecase, pipelineUsecase, integrationRepo, leases, tenantIDs),
	}
}

func (m *Module) Start(ctx context.Context) {
	if err := m.groups.SyncDatasources(ctx); err != nil {
		_ = catcher.Error("integrations: datasource sync failed", err, nil)
	}
	if m.shipped != nil {
		go m.shipped.Start(ctx)
	}
}

func (m *Module) Groups() *usecase.ConfigGroupUsecase { return m.groups }

func (m *Module) Integrations() connectors.IntegrationUsecase { return m.integrations }

func (m *Module) Collectors() connectors.CollectorUsecase { return m.collectors }
