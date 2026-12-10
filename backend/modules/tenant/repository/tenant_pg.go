package repository

import (
	"context"
	"errors"
	"fmt"
	"github.com/google/uuid"

	"gorm.io/gorm"

	"github.com/utmstack/utmstack/backend/modules/tenant/connectors"
	"github.com/utmstack/utmstack/backend/modules/tenant/domain"
	"github.com/utmstack/utmstack/backend/modules/tenant/dto"
)

type pgTenantRepository struct{ db *gorm.DB }

func NewTenantRepository(db *gorm.DB) connectors.TenantRepository {
	return &pgTenantRepository{db: db}
}

func (r *pgTenantRepository) Create(ctx context.Context, t *domain.Tenant) error {
	return r.db.WithContext(ctx).Create(t).Error
}

func (r *pgTenantRepository) Update(ctx context.Context, t *domain.Tenant) error {
	return r.db.WithContext(ctx).Save(t).Error
}

func (r *pgTenantRepository) Delete(ctx context.Context, id uuid.UUID) error {
	return r.db.WithContext(ctx).Where("id = ?", id).Delete(&domain.Tenant{}).Error
}

func (r *pgTenantRepository) FindByID(ctx context.Context, id uuid.UUID) (*domain.Tenant, error) {
	return r.findOne(ctx, "id = ?", id)
}

func (r *pgTenantRepository) findOne(ctx context.Context, query string, arg any) (*domain.Tenant, error) {
	var t domain.Tenant
	err := r.db.WithContext(ctx).Where(query, arg).First(&t).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &t, nil
}

func (r *pgTenantRepository) PurgeAllTenantData(ctx context.Context, id uuid.UUID) error {
	return r.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var tables []string
		if err := tx.Raw(`
			SELECT table_name
			FROM information_schema.columns
			WHERE table_schema = current_schema()
			  AND column_name  = 'tenant_id'
			  AND table_name   <> 'tenant'
		`).Scan(&tables).Error; err != nil {
			return err
		}
		for _, tbl := range tables {
			sql := fmt.Sprintf(`DELETE FROM %q WHERE tenant_id::text = ?`, tbl)
			if err := tx.Exec(sql, id.String()).Error; err != nil {
				return err
			}
		}
		// A person's identity belongs to no tenant, so the loop above never reaches it. Once the last account
		// that used it is gone it would stay behind holding an email and a password nobody can sign in with.
		return tx.Exec(`
			DELETE FROM identity i
			WHERE NOT EXISTS (SELECT 1 FROM "user" u WHERE u.identity_id = i.id)
		`).Error
	})
}

func (r *pgTenantRepository) List(ctx context.Context, f dto.Filter) ([]domain.Tenant, int64, error) {
	q := r.db.WithContext(ctx).Model(&domain.Tenant{})

	if f.ActorID != uuid.Nil {
		q = q.Joins(`JOIN "user" u ON u.tenant_id = tenant.id AND u.status = 'active'
			AND (u.id = ? OR (u.identity_id IS NOT NULL
				AND u.identity_id = (SELECT u2.identity_id FROM "user" u2 WHERE u2.id = ?)))`,
			f.ActorID, f.ActorID)
	}

	if f.Name != "" {
		q = q.Where("name ILIKE ?", "%"+f.Name+"%")
	}
	if f.Status != "" {
		q = q.Where("tenant.status = ?", f.Status)
	}

	// With the actor join, count distinct ids: a person could match more than
	// one user row per tenant.
	var total int64
	var err error
	if f.ActorID != uuid.Nil {
		err = q.Distinct("tenant.id").Count(&total).Error
	} else {
		err = q.Count(&total).Error
	}
	if err != nil {
		return nil, 0, err
	}

	var items []domain.Tenant
	if err := q.Distinct().Order("tenant.created_at DESC").
		Offset(f.Page * f.Size).
		Limit(f.Size).
		Find(&items).Error; err != nil {
		return nil, 0, err
	}

	return items, total, nil
}
