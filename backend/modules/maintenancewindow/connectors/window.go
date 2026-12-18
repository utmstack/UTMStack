package connectors

import (
	"context"

	"github.com/google/uuid"

	"github.com/utmstack/utmstack/backend/modules/maintenancewindow/domain"
	"github.com/utmstack/utmstack/backend/modules/maintenancewindow/dto"
)

type WindowRepository interface {
	Save(ctx context.Context, w *domain.MaintenanceWindow) error
	FindByID(ctx context.Context, id uuid.UUID) (*domain.MaintenanceWindow, error)
	List(ctx context.Context, f dto.WindowFilter) ([]domain.MaintenanceWindow, int64, error)
	Delete(ctx context.Context, id uuid.UUID) error
}

type WindowUsecase interface {
	Create(ctx context.Context, w *domain.MaintenanceWindow) (*domain.MaintenanceWindow, error)
	Update(ctx context.Context, w *domain.MaintenanceWindow) (*domain.MaintenanceWindow, error)
	List(ctx context.Context, f dto.WindowFilter) ([]domain.MaintenanceWindow, int64, error)
	Delete(ctx context.Context, id uuid.UUID) error
}
