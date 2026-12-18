package maintenancewindow

import (
	"github.com/utmstack/utmstack/backend/modules/maintenancewindow/connectors"
	"github.com/utmstack/utmstack/backend/modules/maintenancewindow/handler"
	"github.com/utmstack/utmstack/backend/modules/maintenancewindow/repository"
	"github.com/utmstack/utmstack/backend/modules/maintenancewindow/usecase"
	"gorm.io/gorm"
)

type Module struct {
	windowHandler *handler.WindowHandler
	uc            connectors.WindowUsecase
}

func NewModule(db *gorm.DB) *Module {

	repo := repository.NewWindowRepository(db)
	uc := usecase.NewWindowUsecase(repo)
	handler := handler.NewWindowHandler(uc)

	return &Module{
		windowHandler: handler,
		uc:            uc,
	}
}

func (m *Module) GetWindowHandler() *handler.WindowHandler { return m.windowHandler }

func (m *Module) GetWindowUsecase() connectors.WindowUsecase { return m.uc }
