package tenant

import (
	"github.com/gin-gonic/gin"

	"github.com/utmstack/utmstack/backend/pkg/http/middleware"
)

func RegisterRoutes(api *gin.RouterGroup, m *Module, userAuth, mssp, platform gin.HandlerFunc) {
	h := m.GetTenantHandler()

	read := middleware.RequirePermission("tenant.read")
	write := middleware.RequirePermission("tenant.write")

	g := api.Group("/tenants", userAuth, mssp)

	g.GET("", read, h.List)
	g.GET("/:id", read, platform, h.GetByID)
	g.POST("", write, platform, h.Create)
	g.PUT("/:id", write, platform, h.Update)
	g.DELETE("/:id", write, platform, h.Terminate)
	g.POST("/:id/reactivate", write, platform, h.Reactivate)
	g.DELETE("/:id/permanent", write, platform, h.PermanentlyDelete)
}
