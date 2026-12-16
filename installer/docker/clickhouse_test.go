package docker

import (
	"strings"
	"testing"
)

func TestRenderClickHouseSettingsCapsAQueryAtAShareOfTheContainer(t *testing.T) {
	out := string(renderClickHouseSettings(1000))

	if strings.Contains(out, "<!--LIMITS-->") {
		t.Fatal("the placeholder was left in the settings")
	}
	for _, want := range []string{
		"<max_memory_usage>419430400</max_memory_usage>",
		"<max_bytes_before_external_group_by>209715200</max_bytes_before_external_group_by>",
		"<max_bytes_before_external_sort>209715200</max_bytes_before_external_sort>",
		"<final>1</final>",
	} {
		if !strings.Contains(out, want) {
			t.Errorf("settings lack %s", want)
		}
	}
}
