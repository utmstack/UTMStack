package mcp

import (
	"encoding/json"
	"go/ast"
	"go/parser"
	"go/token"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"testing"
)

// catalog.json is hand-written and served to clients as
// mcp://utmstack/docs/catalog. It is a design document, not a mirror: by its
// own definition, status="implemented" means wired in tools_*.go today and
// status="planned" means scaffolded but not registered. A planned entry is
// therefore fine; what is not fine is the two disagreeing about what is live.
//
// Nothing else notices: the catalog is embedded at build time, so it compiles
// whatever it claims. An AI client reads it to decide what to call.
func TestEveryRegisteredToolIsDocumentedAsImplemented(t *testing.T) {
	registered := registeredToolNames(t)
	status := catalogToolStatus(t)

	var undocumented, mislabelled []string
	for _, name := range registered {
		s, ok := status[name]
		switch {
		case !ok:
			undocumented = append(undocumented, name)
		case s != "implemented":
			mislabelled = append(mislabelled, name+" (marked "+s+")")
		}
	}

	if len(undocumented) > 0 {
		t.Errorf("registered but absent from catalog.json — clients will never know these exist:\n  %s",
			strings.Join(undocumented, "\n  "))
	}
	if len(mislabelled) > 0 {
		t.Errorf("registered but the catalog says they are not — a client reads this as unavailable:\n  %s",
			strings.Join(mislabelled, "\n  "))
	}
}

// The other direction: a tool the catalog swears is live must answer. A planned
// one is a design note and may legitimately have no code behind it.
func TestNothingClaimedImplementedIsMissing(t *testing.T) {
	registered := registeredToolNames(t)
	inCode := make(map[string]bool, len(registered))
	for _, n := range registered {
		inCode[n] = true
	}

	var missing []string
	for name, s := range catalogToolStatus(t) {
		if s == "implemented" && !inCode[name] {
			missing = append(missing, name)
		}
	}
	sort.Strings(missing)

	if len(missing) > 0 {
		t.Errorf("catalog claims these are implemented but nothing registers them:\n  %s",
			strings.Join(missing, "\n  "))
	}
}

// registeredToolNames parses server.go and tools_*.go via go/ast and walks the
// call graph rooted at (*Module).buildServer, collecting every &mcp.Tool{Name}
// literal actually wired into the live server. Commented-out register* calls
// in server.go (e.g. temporarily disabled modules) are naturally excluded,
// while uncommenting them or adding a new tool immediately brings them under
// catalog verification.
func registeredToolNames(t *testing.T) []string {
	t.Helper()

	toolFiles, err := filepath.Glob("tools_*.go")
	if err != nil || len(toolFiles) == 0 {
		t.Fatalf("no tool files found: %v", err)
	}
	files := append([]string{"server.go"}, toolFiles...)

	fset := token.NewFileSet()
	funcs := make(map[string]*ast.FuncDecl)
	var buildServerDecl *ast.FuncDecl

	for _, f := range files {
		if strings.HasSuffix(f, "_test.go") {
			continue
		}
		parsed, err := parser.ParseFile(fset, f, nil, 0)
		if err != nil {
			t.Fatalf("parse %s: %v", f, err)
		}
		for _, decl := range parsed.Decls {
			fn, ok := decl.(*ast.FuncDecl)
			if !ok || fn.Body == nil {
				continue
			}
			if fn.Recv != nil && fn.Name.Name == "buildServer" {
				buildServerDecl = fn
				continue
			}
			if fn.Recv == nil {
				funcs[fn.Name.Name] = fn
			}
		}
	}
	if buildServerDecl == nil {
		t.Fatal("could not find (*Module).buildServer in server.go")
	}

	seen := map[string]bool{}
	visited := map[string]bool{}
	var walk func(fn *ast.FuncDecl)
	walk = func(fn *ast.FuncDecl) {
		ast.Inspect(fn.Body, func(n ast.Node) bool {
			switch node := n.(type) {
			case *ast.CallExpr:
				if id, ok := node.Fun.(*ast.Ident); ok {
					if target, exists := funcs[id.Name]; exists && !visited[id.Name] {
						visited[id.Name] = true
						walk(target)
					}
				}
			case *ast.CompositeLit:
				if !isMCPToolType(node.Type) {
					return true
				}
				for _, elt := range node.Elts {
					kv, ok := elt.(*ast.KeyValueExpr)
					if !ok {
						continue
					}
					key, ok := kv.Key.(*ast.Ident)
					if !ok || key.Name != "Name" {
						continue
					}
					lit, ok := kv.Value.(*ast.BasicLit)
					if !ok || lit.Kind != token.STRING {
						continue
					}
					if val, err := strconv.Unquote(lit.Value); err == nil && val != "" {
						seen[val] = true
					}
				}
			}
			return true
		})
	}
	walk(buildServerDecl)

	return sorted(seen)
}

func isMCPToolType(expr ast.Expr) bool {
	sel, ok := expr.(*ast.SelectorExpr)
	if !ok || sel.Sel.Name != "Tool" {
		return false
	}
	pkg, ok := sel.X.(*ast.Ident)
	return ok && pkg.Name == "mcp"
}

func TestRegisteredToolNamesExcludesCommentedOutRegistrations(t *testing.T) {
	registered := registeredToolNames(t)
	set := make(map[string]bool, len(registered))
	for _, n := range registered {
		set[n] = true
	}

	for _, want := range []string{"alerts.update_status", "incidents.update_status", "maintenance_window.list"} {
		if !set[want] {
			t.Errorf("expected active tool %q to be discovered from buildServer()", want)
		}
	}
	for _, disabled := range []string{"iam.user.list", "integrations.list", "notifications.list"} {
		if set[disabled] {
			t.Errorf("expected commented-out tool %q to be excluded from registeredToolNames()", disabled)
		}
	}
}

func catalogToolStatus(t *testing.T) map[string]string {
	t.Helper()

	data, err := os.ReadFile("catalog.json")
	if err != nil {
		t.Fatalf("read catalog.json: %v", err)
	}
	var doc struct {
		Tools []struct {
			Name   string `json:"name"`
			Status string `json:"status"`
		} `json:"tools"`
	}
	if err := json.Unmarshal(data, &doc); err != nil {
		t.Fatalf("parse catalog.json: %v", err)
	}

	out := make(map[string]string, len(doc.Tools))
	for _, tool := range doc.Tools {
		if tool.Name != "" {
			out[tool.Name] = tool.Status
		}
	}
	return out
}

func sorted(set map[string]bool) []string {
	out := make([]string, 0, len(set))
	for k := range set {
		out = append(out, k)
	}
	sort.Strings(out)
	return out
}
