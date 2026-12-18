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

func (u *windowUsecase) Create(ctx context.Context, w *domain.MaintenanceWindow) (*domain.MaintenanceWindow, error) {
	if w.ID != uuid.Nil {
		return nil, domain.ErrIDForbidden
	}
	if err := w.Validate(); err != nil {
		return nil, err
	}
	now := time.Now().UTC()
	w.CreatedDate = now
	w.ModifiedDate = now
	if err := u.repo.Save(ctx, w); err != nil {
		return nil, err
	}
	return w, nil
}

func (u *windowUsecase) Update(ctx context.Context, w *domain.MaintenanceWindow) (*domain.MaintenanceWindow, error) {
	if w.ID == uuid.Nil {
		return nil, domain.ErrIDRequired
	}
	existing, err := u.repo.FindByID(ctx, w.ID)
	if err != nil {
		return nil, err
	}
	if existing == nil {
		return nil, domain.ErrNotFound
	}
	if err := w.Validate(); err != nil {
		return nil, err
	}
	w.TenantID = existing.TenantID
	w.CreatedDate = existing.CreatedDate
	w.ModifiedDate = time.Now().UTC()
	if err := u.repo.Save(ctx, w); err != nil {
		return nil, err
	}
	return w, nil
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
