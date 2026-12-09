package usecase

import (
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/utmstack/utmstack/backend/modules/iam/domain"
)

func TestDirectoryAccount(t *testing.T) {
	home, other := uuid.New(), uuid.New()
	old, recent := time.Now().Add(-48*time.Hour), time.Now()
	inHome := domain.User{TenantID: home, Status: domain.UserStatusActive, CreatedAt: recent}
	inOtherOld := domain.User{TenantID: other, Status: domain.UserStatusActive, CreatedAt: old}
	inOtherSuspended := domain.User{TenantID: uuid.New(), Status: domain.UserStatusSuspended, CreatedAt: old.Add(-time.Hour)}

	if got := directoryAccount(nil, home); got != nil {
		t.Fatalf("no accounts must give nil, got %v", got)
	}
	if got := directoryAccount([]domain.User{inOtherOld, inHome}, home); got.TenantID != home {
		t.Fatalf("the provider's own tenant wins, got %v", got.TenantID)
	}
	if got := directoryAccount([]domain.User{inOtherSuspended, inOtherOld}, home); got.TenantID != other {
		t.Fatalf("with no account at home the oldest active one wins, got %v", got.TenantID)
	}
	if got := directoryAccount([]domain.User{inOtherSuspended}, home); got == nil || got.Status != domain.UserStatusSuspended {
		t.Fatalf("with only an inactive account it is still returned, so the caller can say why")
	}
}
