package platform

import (
	"bufio"
	"encoding/json"
	"io"
	"strings"
)

// readJournalLines reads newline-delimited lines from r and calls handle for
// each one, with no line-length ceiling. bufio.Scanner caps a token at
// MaxScanTokenSize (64KB by default) and, on a line over that, stops reading
// the whole stream — every entry still behind it is lost too, not just the
// long one. bufio.Reader.ReadString has no such ceiling: it keeps growing its
// own buffer until it finds '\n', so no journal entry is ever dropped for its
// length (ING-F6). Returns nil on a clean EOF, or the first non-EOF read
// error.
func readJournalLines(r io.Reader, handle func(line string)) error {
	reader := bufio.NewReader(r)
	for {
		line, readErr := reader.ReadString('\n')
		line = strings.TrimRight(line, "\r\n")
		if line != "" {
			handle(line)
		}
		if readErr != nil {
			if readErr == io.EOF {
				return nil
			}
			return readErr
		}
	}
}

// parseJournaldLine extracts the journald cursor (__CURSOR) and transport
// (_TRANSPORT) from a single `journalctl -o json` output line in one parse.
func parseJournaldLine(line string) (cursor string, transport string) {
	var entry struct {
		Cursor    string `json:"__CURSOR"`
		Transport string `json:"_TRANSPORT"`
	}
	if err := json.Unmarshal([]byte(line), &entry); err != nil {
		return "", ""
	}
	return entry.Cursor, entry.Transport
}

// shouldSkipJournaldEntry returns true when the entry is a kernel audit copy
// (_TRANSPORT=audit) that is already collected (and reassembled / noise-filtered)
// by the active native auditd collector. When auditd is not tailing, audit
// entries in journald are preserved as a fallback.
func shouldSkipJournaldEntry(transport string, auditdTailing bool) bool {
	return auditdTailing && transport == "audit"
}
