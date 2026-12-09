package usecase

import (
	"context"
	"fmt"
	"strings"

	"github.com/google/uuid"

	"github.com/utmstack/utmstack/backend/pkg/authz"

	"github.com/utmstack/utmstack/backend/modules/tenant/connectors"
	"github.com/utmstack/utmstack/backend/modules/tenant/domain"
	"github.com/utmstack/utmstack/backend/modules/tenant/dto"
)

const defaultPageSize = 25

type tenantUsecase struct {
	repo   connectors.TenantRepository
	admin  connectors.UserProvisioner
	extras []connectors.TenantPurgeFunc
}

func NewTenantUsecase(repo connectors.TenantRepository, admin connectors.UserProvisioner, extras []connectors.TenantPurgeFunc) connectors.TenantUsecase {
	return &tenantUsecase{repo: repo, admin: admin, extras: extras}
}

func (u *tenantUsecase) Create(ctx context.Context, req dto.CreateRequest) (*domain.Tenant, error) {
	name := strings.TrimSpace(req.Name)
	if name == "" {
		return nil, domain.ErrNameRequired
	}

	t := &domain.Tenant{
		ID:     uuid.New(),
		Name:   name,
		Status: domain.StatusActive,
	}
	if err := u.repo.Create(ctx, t); err != nil {
		return nil, err
	}

	if u.admin != nil {
		if err := provisionAdmin(ctx, u.admin, t.ID, req.AdminEmail, "", true); err != nil {
			if delErr := u.repo.Delete(ctx, t.ID); delErr != nil {
				return nil, fmt.Errorf("%w (and the tenant row could not be rolled back: %v)", err, delErr)
			}
			return nil, err
		}
	}

	return t, nil
}

func (u *tenantUsecase) Update(ctx context.Context, id uuid.UUID, req dto.UpdateRequest) (*domain.Tenant, error) {
	t, err := u.GetByID(ctx, id)
	if err != nil {
		return nil, err
	}
	if t.Status == domain.StatusTerminated {
		return nil, domain.ErrAlreadyTerminated
	}

	if name := strings.TrimSpace(req.Name); name != "" {
		t.Name = name
	}

	if req.Status != "" {
		if !validStatus(req.Status) {
			return nil, domain.ErrStatusInvalid
		}
		t.Status = req.Status
	}

	limit, present, err := req.AILimit()
	if err != nil {
		return nil, err
	}
	if present {
		t.Limits.MaxAIRequests = limit
	}
	if !t.Limits.Valid() {
		return nil, domain.ErrLimitNegative
	}

	if err := u.repo.Update(ctx, t); err != nil {
		return nil, err
	}

	return t, nil
}

func (u *tenantUsecase) GetByID(ctx context.Context, id uuid.UUID) (*domain.Tenant, error) {
	t, err := u.repo.FindByID(ctx, id)
	if err != nil {
		return nil, err
	}
	if t == nil {
		return nil, domain.ErrNotFound
	}
	return t, nil
}

func (u *tenantUsecase) List(ctx context.Context, f dto.Filter) ([]domain.Tenant, int64, error) {
	if f.Size <= 0 {
		f.Size = defaultPageSize
	}
	if f.Page < 0 {
		f.Page = 0
	}
	return u.repo.List(ctx, f)
}

func (u *tenantUsecase) Terminate(ctx context.Context, id uuid.UUID) error {
	// Authorisation reads from this tenant: terminating it leaves no way back.
	if id.String() == authz.DefaultTenantID {
		return domain.ErrDefaultTenant
	}

	t, err := u.GetByID(ctx, id)
	if err != nil {
		return err
	}
	if t.Status == domain.StatusTerminated {
		return nil
	}

	t.Status = domain.StatusTerminated

	return u.repo.Update(ctx, t)
}

func (u *tenantUsecase) Reactivate(ctx context.Context, id uuid.UUID) (*domain.Tenant, error) {
	if id.String() == authz.DefaultTenantID {
		return nil, domain.ErrDefaultTenant
	}
	t, err := u.GetByID(ctx, id)
	if err != nil {
		return nil, err
	}
	if t.Status != domain.StatusTerminated {
		return nil, domain.ErrNotTerminated
	}
	t.Status = domain.StatusActive
	if err := u.repo.Update(ctx, t); err != nil {
		return nil, err
	}
	return t, nil
}

func (u *tenantUsecase) PermanentlyDelete(ctx context.Context, id uuid.UUID) error {
	if id.String() == authz.DefaultTenantID {
		return domain.ErrDefaultTenant
	}
	t, err := u.GetByID(ctx, id)
	if err != nil {
		return err
	}
	if t.Status != domain.StatusTerminated {
		return domain.ErrNotTerminated
	}
	for _, purge := range u.extras {
		if err := purge(ctx, id); err != nil {
			return fmt.Errorf("external purge: %w", err)
		}
	}
	if err := u.repo.PurgeAllTenantData(ctx, id); err != nil {
		return err
	}
	return u.repo.Delete(ctx, id)
}

func validStatus(s domain.TenantStatus) bool {
	switch s {
	case domain.StatusActive, domain.StatusSuspended, domain.StatusTerminated:
		return true
	}
	return false
}
