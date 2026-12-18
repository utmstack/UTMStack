package maintenancewindow

import (
	"github.com/gin-gonic/gin"
	"github.com/utmstack/utmstack/backend/pkg/http/middleware"
)

func RegisterRoutes(api *gin.RouterGroup, m *Module, userAuth, enterprise, platform gin.HandlerFunc) {
	h := m.GetWindowHandler()
	if h == nil {
		return
	}

	read := middleware.RequirePermission("maintenancewindow.read")
	write := middleware.RequirePermission("maintenancewindow.write")

	g := api.Group("/maintenance-windows", userAuth, enterprise, platform)

	g.GET("", read, h.List)
	g.POST("", write, h.Upsert)
	g.DELETE("/:id", write, h.Delete)
}
