package mcp

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"github.com/modelcontextprotocol/go-sdk/mcp"
	"github.com/utmstack/utmstack/backend/pkg/http/middleware"
	"github.com/utmstack/utmstack/backend/pkg/jwt"
)

func TestNativeGuideAccess(t *testing.T) {
	module := testModule()
	registerIntegrationGuides(module.server)
	signer := jwt.NewSigner("test-only", time.Hour)
	user := uuid.New()
	token, _, err := signer.Sign(user, "reader@example.test", nil, nil, uuid.New(), "tenant", false)
	if err != nil {
		t.Fatal(err)
	}
	auth := middleware.Authenticate(signer, func(_ context.Context, key, _ string) (*middleware.Actor, error) {
		if key != "test-key" {
			return nil, nil
		}
		return &middleware.Actor{UserID: user, TenantID: "tenant"}, nil
	}, "", nil, nil)
	router := gin.New()
	RegisterRoutes(router.Group("/api/v1"), module, auth)
	httpServer := httptest.NewServer(router)
	defer httpServer.Close()
	endpoint := httpServer.URL + "/api/v1/mcp"
	response, err := http.Get(endpoint + "/health")
	if err != nil {
		t.Fatal(err)
	}
	response.Body.Close()
	if response.StatusCode != http.StatusUnauthorized {
		t.Fatalf("anonymous health check returned %d", response.StatusCode)
	}

	for name, creds := range map[string]map[string]string{"apiKey": {"Utm-Api-Key": "test-key"}, "jwt": {"Authorization": "Bearer " + token}} {
		t.Run(name, func(t *testing.T) {
			ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
			defer cancel()
			client := mcp.NewClient(&mcp.Implementation{Name: "guide-reader", Version: "1"}, nil)
			session, err := client.Connect(ctx, &mcp.StreamableClientTransport{Endpoint: endpoint, HTTPClient: &http.Client{Transport: headers{creds}}}, nil)
			if err != nil {
				t.Fatal(err)
			}
			defer session.Close()
			list, err := session.ListResources(ctx, nil)
			if err != nil {
				t.Fatal(err)
			}
			seen := map[string]bool{}
			for _, r := range list.Resources {
				seen[r.URI] = true
			}
			for _, slug := range []string{"docker-engine", "kubernetes", "custom-application"} {
				uri := "mcp://utmstack/guides/" + slug
				if !seen[uri] {
					t.Fatalf("missing %s", uri)
				}
				got, err := session.ReadResource(ctx, &mcp.ReadResourceParams{URI: uri})
				if err != nil {
					t.Fatal(err)
				}
				var body struct {
					Title string
					Steps []struct{ Text string }
				}
				if len(got.Contents) != 1 || json.Unmarshal([]byte(got.Contents[0].Text), &body) != nil || body.Title == "" || len(body.Steps) < 2 {
					t.Fatalf("invalid resource %s", uri)
				}
			}
		})
	}
}
