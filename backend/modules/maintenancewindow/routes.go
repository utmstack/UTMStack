package maintenancewindow

import (
	"github.com/gin-gonic/gin"
	"github.com/utmstack/utmstack/backend/modules/maintenancewindow/handler"
	"github.com/utmstack/utmstack/backend/pkg/http/middleware"
)

type Module struct {
	windowHandler *handler.WindowHandler
}

func NewModule() *Module {
	return &Module{}
}

func (m *Module) SetWindowHandler(h *handler.WindowHandler) { m.windowHandler = h }
func (m *Module) WindowHandler() *handler.WindowHandler     { return m.windowHandler }

func RegisterRoutes(api *gin.RouterGroup, m *Module, userAuth gin.HandlerFunc) {
	h := m.WindowHandler()
	if h == nil {
		return
	}

	read := middleware.RequirePermission("maintenancewindow.read")
	write := middleware.RequirePermission("maintenancewindow.write")

	g := api.Group("/maintenance-windows", userAuth)

	g.GET("", read, h.List)
	g.POST("", write, h.Create)
	g.PUT("/:id", write, h.Update)
	g.DELETE("/:id", write, h.Delete)
}
