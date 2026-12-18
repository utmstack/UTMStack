package maintenancewindow

import (
	"github.com/utmstack/utmstack/backend/modules/maintenancewindow/handler"
	"github.com/utmstack/utmstack/backend/modules/maintenancewindow/repository"
	"github.com/utmstack/utmstack/backend/modules/maintenancewindow/usecase"
	"gorm.io/gorm"
)

type Module struct {
	windowHandler *handler.WindowHandler
}


func NewModule(db *gorm.DB) *Module {

	repo:=repository.NewWindowRepository(db)
	uc := usecase.NewWindowUsecase(repo)
	handler:= handler.NewWindowHandler(uc)

	return &Module{
		windowHandler:handler,
	}
}

func (m *Module) GetWindowHandler() *handler.WindowHandler     { return m.windowHandler }
