package middleware

import (
	"github.com/gin-gonic/gin"
	"github.com/utmstack/utmstack/backend/pkg/authz"
)

// PlatformTenantForAnonymous gives a request that has not signed in the platform's own tenant. There is one
// address for every tenant and nothing in it says which one a visitor belongs to, so what is shown before
// sign-in (the login page, its branding, its identity providers) is the platform's. A signed-in request gets
// its tenant from its credential instead, which replaces this one.
func PlatformTenantForAnonymous(isMSSP func() bool, internalKey string) gin.HandlerFunc {
	return func(c *gin.Context) {
		if isMSSP == nil || !isMSSP() || HasInternalKey(c, internalKey) {
			c.Next()
			return
		}
		c.Request = c.Request.WithContext(authz.WithTenantID(c.Request.Context(), authz.DefaultTenantID))
		c.Next()
	}
}
