package billing

import (
	"github.com/gin-gonic/gin"
	"github.com/utmstack/utmstack/backend/modules/billing/handler"
	"github.com/utmstack/utmstack/backend/pkg/http/middleware"
)

func RegisterRoutes(api *gin.RouterGroup, m *Module, userAuth gin.HandlerFunc) {
	vh := handler.NewVersionHandler(m.Version(), m.License())
	lh := handler.NewLicenseHandler(m.License())
	qh := handler.NewQuotaHandler(m.Quota())

	g := api.Group("/billing", userAuth)
	g.GET("/version", vh.Get)
	g.GET("/license", lh.Get)
	g.POST("/license", middleware.RequirePlatform(), lh.Upload)
	g.GET("/datasource-quota", middleware.RequirePlatform(), qh.Get)
	g.GET("/source-quota", middleware.RequireInternal(), qh.SourceQuota)
}
