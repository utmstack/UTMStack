package mcp

import (
	"context"
	_ "embed"
	"encoding/json"

	"github.com/modelcontextprotocol/go-sdk/mcp"
)

// The integration cards import the same file so clients receive the instructions shown in the UI.
//
//go:embed guides/recipes.json
var integrationGuides []byte

func registerIntegrationGuides(srv *mcp.Server) {
	var guides map[string]struct {
		Title string `json:"title"`
		Steps []struct {
			ID    string `json:"id"`
			Title string `json:"title"`
			Text  string `json:"text"`
			Code  string `json:"code,omitempty"`
		} `json:"steps"`
		Sources []string `json:"sources"`
	}
	if err := json.Unmarshal(integrationGuides, &guides); err != nil {
		panic(err)
	}
	for slug, guide := range guides {
		srv.AddResource(&mcp.Resource{
			URI:      "mcp://utmstack/guides/" + slug,
			Name:     guide.Title,
			MIMEType: "application/json",
		}, func(_ context.Context, req *mcp.ReadResourceRequest) (*mcp.ReadResourceResult, error) {
			return jsonResource(req.Params.URI, guide)
		})
	}
}
