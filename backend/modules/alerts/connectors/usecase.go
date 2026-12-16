package connectors

import (
	"context"
	"encoding/json"

	"github.com/google/uuid"
	"github.com/utmstack/utmstack/backend/modules/alerts/domain"
	"github.com/utmstack/utmstack/backend/modules/alerts/dto"
	"github.com/utmstack/utmstack/backend/pkg/common_models"
)

type CorrelationResolver interface {
	AfterEventsByRuleName(name string) (json.RawMessage, bool)
}

type AdversaryUsecase interface {
	FetchAdversaryAlerts(ctx context.Context, filters []common_models.FilterType) ([]dto.AdversaryResponse, error)
}

type AlertMailer interface {
	// Enabled says whether there is anybody to write to. It is a cheap check that lets the caller skip
	// reading the alert when nobody would get the e-mail.
	Enabled(ctx context.Context) bool
	SendAlertRaised(ctx context.Context, alert domain.UtmAlert) error
}

// RaisedHook is told when an alert has just been raised (not an echo of a grouped one), with the
// tenant it belongs to. Whatever it does must not hold the notification back.
type RaisedHook func(ctx context.Context, tenantID, alertID string) error

type AlertUsecase interface {
	// AddRaisedHook registers something to run for each new alert, besides the e-mail.
	AddRaisedHook(h RaisedHook)
	UpdateStatus(ctx context.Context, userEmail string, req dto.UpdateAlertStatusRequest) error
	NotifyRaised(ctx context.Context, alertID string) error
	UpdateNotes(ctx context.Context, userEmail string, alertID string, notes string) error
	// RecordAssessment stores an AI assessment without touching the analyst's notes.
	RecordAssessment(ctx context.Context, userEmail string, alertID string, assessment string) error
	UpdateAssignee(ctx context.Context, userEmail string, alertID string, assignee string) error
	UpdateTags(ctx context.Context, userEmail string, req dto.UpdateAlertTagsRequest) error
	ConvertToIncident(ctx context.Context, userEmail string, req dto.ConvertToIncidentRequest) error
	UnConvertFromIncident(ctx context.Context, userEmail string, req dto.UnConvertFromIncidentRequest) error
	CountOpenAlerts(ctx context.Context) (*dto.CountOpenAlertsResponse, error)
	RelatedLogs(ctx context.Context, alertID string) (*dto.RelatedLogsResponse, error)
	ListEchoes(ctx context.Context, parentID string, page, size int, sortBy, sortOrder string) ([]domain.UtmAlert, int64, error)
	SetCorrelationResolver(r CorrelationResolver)
}

type AlertTagUsecase interface {
	Create(ctx context.Context, req dto.CreateAlertTagRequest) (*domain.AlertTag, error)
	Update(ctx context.Context, req dto.UpdateAlertTagRequest) (*domain.AlertTag, error)
	List(ctx context.Context, filters dto.AlertTagFilters) ([]domain.AlertTag, int64, error)
	GetByID(ctx context.Context, id uuid.UUID) (*domain.AlertTag, error)
	Delete(ctx context.Context, id uuid.UUID) error
}

type AlertTagRuleUsecase interface {
	Create(ctx context.Context, req dto.CreateAlertTagRuleRequest) (*dto.AlertTagRuleResponse, error)
	Update(ctx context.Context, req dto.UpdateAlertTagRuleRequest) (*dto.AlertTagRuleResponse, error)
	List(ctx context.Context, filters dto.AlertTagRuleFilters) ([]dto.AlertTagRuleResponse, int64, error)
	GetByID(ctx context.Context, id uuid.UUID) (*dto.AlertTagRuleResponse, error)
	GetByIDs(ctx context.Context, ids []uuid.UUID) ([]dto.AlertTagRuleResponse, error)
	Delete(ctx context.Context, id uuid.UUID) error
	ListActiveResolved(ctx context.Context) ([]dto.ActiveAlertTagRule, error)
}
