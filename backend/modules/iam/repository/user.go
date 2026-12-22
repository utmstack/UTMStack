package repository

import (
	"context"
	"errors"
	"strings"

	"github.com/google/uuid"
	"github.com/utmstack/utmstack/backend/modules/iam/connectors"
	"github.com/utmstack/utmstack/backend/modules/iam/domain"
	"github.com/utmstack/utmstack/backend/pkg/tenancy"
	"gorm.io/gorm"
)

type pgUserRepository struct {
	db *gorm.DB
}

func NewUserRepository(db *gorm.DB) connectors.UserRepository {
	return &pgUserRepository{db: db}
}

func normalizeEmail(email string) string {
	return strings.ToLower(strings.TrimSpace(email))
}

func (r *pgUserRepository) FindByID(ctx context.Context, id uuid.UUID) (*domain.User, error) {
	var u domain.User
	if err := r.db.WithContext(ctx).Where("id = ?", id).First(&u).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, nil
		}
		return nil, err
	}
	return &u, nil
}


func (r *pgUserRepository) RemoveUser(ctx context.Context, userID uuid.UUID) error {
	var u domain.User
	all := tenancy.WithAllTenants(ctx)
	err := r.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		result := tx.Where("id = ?", userID).First(&u)
		if result.Error != nil {
			return result.Error
		}
		if u.Status != domain.UserStatusInactive && u.Status != domain.UserStatusPending {
			return errors.New("User must be deactivated first")
		}
		if err := tx.Where("id = ?", userID).Delete(&u).Error; err != nil {
			return err
		}
		if u.IdentityID != nil {
			var remaining int64
			if err := tx.WithContext(all).Model(&domain.User{}).Where("identity_id = ?", *u.IdentityID).Count(&remaining).Error; err != nil {
				return err
			}
			if remaining == 0 {
				if err := tx.WithContext(all).Where("id = ?", *u.IdentityID).Delete(&domain.Identity{}).Error; err != nil {
					return err
				}
			}
		}
		return nil
	})
	return err
}

func (r *pgUserRepository) FindByEmail(ctx context.Context, email string) (*domain.User, error) {
	var u domain.User
	err := r.db.WithContext(ctx).Where("email = ?", normalizeEmail(email)).First(&u).Error
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, nil
		}
		return nil, err
	}
	return &u, nil
}

func (r *pgUserRepository) List(ctx context.Context, f connectors.ListUsersFilter) ([]domain.User, int64, error) {
	if f.Page < 1 {
		f.Page = 1
	}
	if f.PageSize < 1 || f.PageSize > 200 {
		f.PageSize = 20
	}

	q := r.db.WithContext(ctx).Model(&domain.User{})
	if len(f.IDs) > 0 {
		q = q.Where("id IN ?", f.IDs)
	}
	if f.Search != "" {
		like := "%" + f.Search + "%"
		q = q.Where("email ILIKE ? OR name ILIKE ?", like, like)
	}

	var total int64
	if err := q.Count(&total).Error; err != nil {
		return nil, 0, err
	}

	var users []domain.User
	if err := q.
		Order("created_at ASC, id ASC").
		Offset((f.Page - 1) * f.PageSize).
		Limit(f.PageSize).
		Find(&users).Error; err != nil {
		return nil, 0, err
	}
	return users, total, nil
}

func (r *pgUserRepository) FindAccountsByIdentity(ctx context.Context, identityID uuid.UUID) ([]domain.User, error) {
	var accounts []domain.User
	err := r.db.WithContext(tenancy.WithAllTenants(ctx)).
		Where("identity_id = ?", identityID).Order("created_at ASC").Find(&accounts).Error
	return accounts, err
}

func (r *pgUserRepository) FindAccountsByEmail(ctx context.Context, email string) ([]domain.User, *domain.Identity, error) {
	all := tenancy.WithAllTenants(ctx)
	email = normalizeEmail(email)

	var accounts []domain.User
	if err := r.db.WithContext(all).Where("email = ?", email).Order("created_at ASC").Find(&accounts).Error; err != nil {
		return nil, nil, err
	}
	if len(accounts) == 0 {
		return nil, nil, nil
	}

	var identity *domain.Identity
	for _, a := range accounts {
		if a.IdentityID == nil {
			continue
		}
		var i domain.Identity
		err := r.db.WithContext(all).First(&i, "id = ?", *a.IdentityID).Error
		if errors.Is(err, gorm.ErrRecordNotFound) {
			continue
		}
		if err != nil {
			return nil, nil, err
		}
		identity = &i
		break
	}
	return accounts, identity, nil
}

// Create makes the account and attaches it to the person's identity, creating the identity if this is the
// first account with that email. When the identity already exists its password stays: whoever creates an
// account in a tenant must not be able to choose the password the person signs in to every other tenant with.
func (r *pgUserRepository) Create(ctx context.Context, u *domain.User) error {
	u.Email = normalizeEmail(u.Email)
	all := tenancy.WithAllTenants(ctx)

	return r.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var identity domain.Identity
		err := tx.WithContext(all).Where("email = ?", u.Email).First(&identity).Error
		switch {
		case err == nil:
			if identity.PasswordHash != nil && *identity.PasswordHash != "" {
				u.PasswordHash = identity.PasswordHash
			} else if u.PasswordHash != nil && *u.PasswordHash != "" {
				// The existing identity has no password yet (e.g. an unaccepted invite),
				// so persist the new local password instead of wiping u.PasswordHash to NULL.
				if err := tx.WithContext(all).Model(&domain.Identity{}).Where("id = ?", identity.ID).
					Update("password_hash", *u.PasswordHash).Error; err != nil {
					return err
				}
				if err := tx.WithContext(all).Model(&domain.User{}).
					Where("identity_id = ? AND (password_hash IS NULL OR password_hash = '')", identity.ID).
					Update("password_hash", *u.PasswordHash).Error; err != nil {
					return err
				}
			}
		case errors.Is(err, gorm.ErrRecordNotFound):
			identity = domain.Identity{ID: uuid.New(), Email: u.Email, PasswordHash: u.PasswordHash}
			if err := tx.WithContext(all).Create(&identity).Error; err != nil {
				return err
			}
		default:
			return err
		}
		u.IdentityID = &identity.ID
		return tx.Create(u).Error
	})
}

func (r *pgUserRepository) Update(ctx context.Context, u *domain.User) error {
	u.Email = normalizeEmail(u.Email)
	return r.db.WithContext(ctx).Save(u).Error
}

// UpdatePassword changes the person's password, which is one for all their tenants. The account is looked up
// in the caller's tenant, so a tenant can only reach its own accounts; the identity and the copy each of the
// person's accounts keeps are then updated together.
func (r *pgUserRepository) UpdatePassword(ctx context.Context, userID uuid.UUID, hash string) error {
	return r.db.Transaction(func(tx *gorm.DB) error {
		var u domain.User
		if err := tx.WithContext(ctx).Select("id", "identity_id").First(&u, "id = ?", userID).Error; err != nil {
			return err
		}
		if u.IdentityID == nil {
			return tx.WithContext(ctx).Model(&domain.User{}).Where("id = ?", userID).Update("password_hash", hash).Error
		}
		all := tenancy.WithAllTenants(ctx)
		if err := tx.WithContext(all).Model(&domain.Identity{}).Where("id = ?", *u.IdentityID).
			Update("password_hash", hash).Error; err != nil {
			return err
		}
		return tx.WithContext(all).Model(&domain.User{}).Where("identity_id = ?", *u.IdentityID).
			Update("password_hash", hash).Error
	})
}

func (r *pgUserRepository) UpdateStatus(ctx context.Context, userID uuid.UUID, status domain.UserStatus) error {
	return r.db.WithContext(ctx).Model(&domain.User{}).
		Where("id = ?", userID).
		Update("status", status).Error
}

func (r *pgUserRepository) Count(ctx context.Context) (int64, error) {
	var n int64
	err := r.db.WithContext(ctx).Model(&domain.User{}).Count(&n).Error
	return n, err
}

func (r *pgUserRepository) ExistsByEmail(ctx context.Context, email string, excludeID uuid.UUID) (bool, error) {
	var n int64
	q := r.db.WithContext(ctx).Model(&domain.User{}).
		Where("email = ?", normalizeEmail(email))
	if excludeID != uuid.Nil {
		q = q.Where("id <> ?", excludeID)
	}
	err := q.Count(&n).Error
	return n > 0, err
}

func (r *pgUserRepository) FindPermissionsByUserID(ctx context.Context, userID uuid.UUID) ([]string, error) {
	var names []string
	err := r.db.WithContext(ctx).Model(&domain.UserRole{}).
		Select("DISTINCT rp.permission_name").
		Joins("JOIN role_permission rp ON rp.role_id = user_role.role_id").
		Where("user_role.user_id = ?", userID).
		Scan(&names).Error
	return names, err
}

func (r *pgUserRepository) FindRolesByUserID(ctx context.Context, userID uuid.UUID) ([]domain.Role, error) {
	var roles []domain.Role
	err := r.db.WithContext(ctx).Model(&domain.UserRole{}).
		Select("r.*").
		Joins("JOIN role r ON r.id = user_role.role_id").
		Where("user_role.user_id = ?", userID).
		Order("r.name").
		Scan(&roles).Error
	return roles, err
}

func (r *pgUserRepository) FindRolesByUserIDs(ctx context.Context, userIDs []uuid.UUID) (map[uuid.UUID][]domain.Role, error) {
	out := make(map[uuid.UUID][]domain.Role, len(userIDs))
	if len(userIDs) == 0 {
		return out, nil
	}

	type row struct {
		UserID uuid.UUID
		domain.Role
	}
	var rows []row
	err := r.db.WithContext(ctx).Model(&domain.UserRole{}).
		Select("user_role.user_id AS user_id, r.*").
		Joins("JOIN role r ON r.id = user_role.role_id").
		Where("user_role.user_id IN ?", userIDs).
		Order("user_role.user_id, r.name").
		Scan(&rows).Error
	if err != nil {
		return nil, err
	}
	for _, rw := range rows {
		out[rw.UserID] = append(out[rw.UserID], rw.Role)
	}
	return out, nil
}
