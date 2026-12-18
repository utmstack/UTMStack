package repository

import (
	"context"
	"errors"

	"github.com/google/uuid"
	"gorm.io/gorm"

	"github.com/utmstack/utmstack/backend/modules/maintenancewindow/connectors"
	"github.com/utmstack/utmstack/backend/modules/maintenancewindow/domain"
	"github.com/utmstack/utmstack/backend/modules/maintenancewindow/dto"
)

type pgWindowRepository struct{ db *gorm.DB }

func NewWindowRepository(db *gorm.DB) connectors.WindowRepository {
	return &pgWindowRepository{db: db}
}

func (r *pgWindowRepository) Save(ctx context.Context, w *domain.MaintenanceWindow) error {
	return r.db.WithContext(ctx).Save(w).Error
}

func (r *pgWindowRepository) FindByID(ctx context.Context, id uuid.UUID) (*domain.MaintenanceWindow, error) {
	var w domain.MaintenanceWindow
	err := r.db.WithContext(ctx).First(&w, id).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &w, nil
}

func (r *pgWindowRepository) List(ctx context.Context, f dto.WindowFilter) ([]domain.MaintenanceWindow, int64, error) {
	q := r.db.WithContext(ctx).Model(&domain.MaintenanceWindow{})
	if f.Weekday != nil {
		q = q.Where("weekday = ?", *f.Weekday)
	}
	var total int64
	if err := q.Count(&total).Error; err != nil {
		return nil, 0, err
	}
	var items []domain.MaintenanceWindow
	if err := q.Order("weekday ASC, start_time ASC").Offset(f.Offset()).Limit(f.Limit()).Find(&items).Error; err != nil {
		return nil, 0, err
	}
	return items, total, nil
}

func (r *pgWindowRepository) Delete(ctx context.Context, id uuid.UUID) error {
	return r.db.WithContext(ctx).Delete(&domain.MaintenanceWindow{}, id).Error
}

// Upsert replaces the tenant's whole window set in one transaction: every
// existing row is deleted, then the incoming set is inserted.
func (r *pgWindowRepository) Upsert(ctx context.Context, tenantID uuid.UUID, windows []domain.MaintenanceWindow) ([]domain.MaintenanceWindow, error) {
	var out []domain.MaintenanceWindow
	err := r.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if err := tx.Where("tenant_id = ?", tenantID).Delete(&domain.MaintenanceWindow{}).Error; err != nil {
			return err
		}
		if len(windows) == 0 {
			return nil
		}
		if err := tx.Create(&windows).Error; err != nil {
			return err
		}
		out = windows
		return nil
	})
	if err != nil {
		return nil, err
	}
	return out, nil
}
