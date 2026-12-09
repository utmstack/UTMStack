package middleware

import (
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/gin-gonic/gin"

	"github.com/utmstack/utmstack/backend/pkg/authz"
)

const testInternalKey = "internal-key"

func init() { gin.SetMode(gin.TestMode) }

func runAnonymous(isMSSP func() bool, req *http.Request) (tenant string, reached bool) {
	rec := httptest.NewRecorder()
	engine := gin.New()
	engine.Use(PlatformTenantForAnonymous(isMSSP, testInternalKey))
	engine.GET("/x", func(c *gin.Context) {
		reached = true
		tenant = authz.TenantIDFromContext(c.Request.Context())
		c.Status(http.StatusOK)
	})
	engine.ServeHTTP(rec, req)
	return tenant, reached
}

// There is one address for every tenant, whatever the Host says.
func TestAnonymousRequestsBelongToThePlatformWhateverTheHost(t *testing.T) {
	for _, host := range []string{"app.example.com", "customer.example.com", "10.0.0.5:443"} {
		r := httptest.NewRequest(http.MethodGet, "/x", nil)
		r.Host = host
		tenant, reached := runAnonymous(func() bool { return true }, r)
		if !reached || tenant != authz.DefaultTenantID {
			t.Errorf("host %q: reached=%v tenant=%q, want the platform's tenant", host, reached, tenant)
		}
	}
}

// Outside MSSP mode nothing is stamped: the single tenant is implicit there.
func TestAnonymousRequestsAreLeftAloneWithoutMSSP(t *testing.T) {
	tenant, reached := runAnonymous(func() bool { return false }, httptest.NewRequest(http.MethodGet, "/x", nil))
	if !reached || tenant != "" {
		t.Fatalf("reached=%v tenant=%q, want it untouched", reached, tenant)
	}
}

func TestInternalCallsAreLeftAlone(t *testing.T) {
	r := httptest.NewRequest(http.MethodGet, "/x", nil)
	r.Header.Set(InternalKeyHeader, testInternalKey)
	tenant, reached := runAnonymous(func() bool { return true }, r)
	if !reached || tenant != "" {
		t.Fatalf("reached=%v tenant=%q: an internal call names its own tenant", reached, tenant)
	}
}
