package maintenancewindow

import (
	"github.com/gin-gonic/gin"
	"github.com/utmstack/utmstack/backend/pkg/http/middleware"
)


func RegisterRoutes(api *gin.RouterGroup, m *Module, userAuth,enterprise gin.HandlerFunc) {
	h := m.GetWindowHandler()
	if h == nil {
		return
	}

	read := middleware.RequirePermission("maintenancewindow.read")
	write := middleware.RequirePermission("maintenancewindow.write")

	g := api.Group("/maintenance-windows", userAuth,enterprise)

	g.GET("", read, h.List)
	g.POST("", write, h.Create)
	g.PUT("/:id", write, h.Update)
	g.DELETE("/:id", write, h.Delete)
}
