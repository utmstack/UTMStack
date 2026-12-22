package mcp

import (
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"testing"
)

// The MCP SDK refuses a jsonschema tag that begins with "WORD=" (it reads it as the old key=value form), and
// Add panics when inferring a tool's schema fails. The backend registers every tool while it starts, so one
// such tag keeps it from starting at all. Modules whose dependencies a test leaves nil never register their
// tools in a test, so this reads the tags from the source instead.
var wordEquals = regexp.MustCompile(`jsonschema:"([A-Za-z0-9_]+=)`)

func TestNoJSONSchemaTagStartsWithWordEquals(t *testing.T) {
	files, err := filepath.Glob("*.go")
	if err != nil {
		t.Fatal(err)
	}

	for _, f := range files {
		if strings.HasSuffix(f, "_test.go") {
			continue
		}

		src, err := os.ReadFile(f)
		if err != nil {
			t.Fatal(err)
		}

		for i, line := range strings.Split(string(src), "\n") {
			if m := wordEquals.FindStringSubmatch(line); m != nil {
				t.Errorf("%s:%d: a jsonschema tag begins with %q, which the MCP SDK rejects and makes the backend panic at startup; "+
					"write it as a sentence, for example \"day of the week, 0 (Sunday) to 6 (Saturday)\"", f, i+1, m[1])
			}
		}
	}
}

func TestMaintenanceToolInputsInferASchema(t *testing.T) {
	cases := map[string]func() error{
		"mwListInput":   func() error { _, err := inputSchemaFor[mwListInput](); return err },
		"mwWindowInput": func() error { _, err := inputSchemaFor[mwWindowInput](); return err },
		"mwUpsertInput": func() error { _, err := inputSchemaFor[mwUpsertInput](); return err },
		"mwIDInput":     func() error { _, err := inputSchemaFor[mwIDInput](); return err },
	}

	for name, infer := range cases {
		t.Run(name, func(t *testing.T) {
			if err := infer(); err != nil {
				t.Fatalf("inferring the schema: %v", err)
			}
		})
	}
}
