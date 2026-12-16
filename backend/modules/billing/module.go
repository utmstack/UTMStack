package billing

import (
	"context"

	"github.com/utmstack/utmstack/backend/modules/billing/usecase"
)

var (
	PublicKey   string
	EncryptSalt string
)

type Module struct {
	version *usecase.VersionUsecase
	license *usecase.LicenseService
	quota   *usecase.Quota
}

func NewModule(updatesDir, devLicense string) *Module {
	license := usecase.NewLicenseService(updatesDir, PublicKey, EncryptSalt)
	if devLicense != "" {
		license.UseDevLicense(devLicense)
	}
	return &Module{
		version: usecase.NewVersionUsecase(updatesDir),
		license: license,
		quota:   usecase.NewQuota(license),
	}
}

func (m *Module) Start(ctx context.Context) {
	m.license.Start(ctx)
}

func (m *Module) Version() *usecase.VersionUsecase { return m.version }

func (m *Module) License() *usecase.LicenseService { return m.license }

func (m *Module) Quota() *usecase.Quota { return m.quota }

func (m *Module) SetQuotaStats(stats usecase.SourceUsageReader) {
	if m.quota != nil {
		m.quota.SetStats(stats)
	}
}
