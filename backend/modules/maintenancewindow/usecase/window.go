package usecase

import (
	"context"
	"time"

	"github.com/google/uuid"

	"github.com/utmstack/utmstack/backend/modules/maintenancewindow/connectors"
	"github.com/utmstack/utmstack/backend/modules/maintenancewindow/domain"
	"github.com/utmstack/utmstack/backend/modules/maintenancewindow/dto"
)

type windowUsecase struct {
	repo connectors.WindowRepository
}

func NewWindowUsecase(repo connectors.WindowRepository) connectors.WindowUsecase {
	return &windowUsecase{repo: repo}
}

func (u *windowUsecase) Upsert(ctx context.Context, req dto.UpdateWindowUpsertDto) ([]domain.MaintenanceWindow, error) {
	now := time.Now().UTC()
	windows := make([]domain.MaintenanceWindow, 0, len(req.Window))
	for _, w := range req.Window {
		wm := domain.MaintenanceWindow{
			TenantID:     req.TenantID,
			Weekday:      w.Weekday,
			StartTime:    w.StartTime,
			EndTime:      w.EndTime,
			CreatedDate:  now,
			ModifiedDate: now,
		}
		if err := wm.Validate(); err != nil {
			return nil, err
		}
		windows = append(windows, wm)
	}
	return u.repo.Upsert(ctx, req.TenantID, windows)
}

func (u *windowUsecase) List(ctx context.Context, f dto.WindowFilter) ([]domain.MaintenanceWindow, int64, error) {
	return u.repo.List(ctx, f)
}

func (u *windowUsecase) Delete(ctx context.Context, id uuid.UUID) error {
	existing, err := u.repo.FindByID(ctx, id)
	if err != nil {
		return err
	}
	if existing == nil {
		return domain.ErrNotFound
	}
	return u.repo.Delete(ctx, id)
}
