package syslog

import (
	"bufio"
	"context"
	"errors"
	"io"
	"net"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/utmstack/UTMStack/agent/models"
	"github.com/utmstack/UTMStack/agent/utils"
)

func TestUDPBufferSizeSupportsFullDatagram(t *testing.T) {
	if UDPBufferSize < 65535 {
		t.Fatalf("UDPBufferSize = %d, want >= 65535 to avoid wsarecvfrom truncation", UDPBufferSize)
	}
}

func TestReadSyslogMessage_CleanEOFAtMessageBoundary(t *testing.T) {
	reader := bufio.NewReader(strings.NewReader("<34>first message\n<34>second message\n"))

	msg1, err := readSyslogMessage(reader)
	if err != nil || msg1 != "<34>first message\n" {
		t.Fatalf("msg1 = (%q, %v), want (%q, nil)", msg1, err, "<34>first message\n")
	}

	msg2, err := readSyslogMessage(reader)
	if err != nil || msg2 != "<34>second message\n" {
		t.Fatalf("msg2 = (%q, %v), want (%q, nil)", msg2, err, "<34>second message\n")
	}

	_, err = readSyslogMessage(reader)
	if !errors.Is(err, io.EOF) {
		t.Fatalf("expected io.EOF after clean close, got: %v", err)
	}
}

func TestReadSyslogMessage_NewlineFrameWithoutTrailingLFBeforeEOF(t *testing.T) {
	reader := bufio.NewReader(strings.NewReader("<134>single message without newline"))

	msg, err := readSyslogMessage(reader)
	if err != nil {
		t.Fatalf("expected final message before EOF to succeed, got error: %v", err)
	}
	if msg != "<134>single message without newline" {
		t.Fatalf("msg = %q, want %q", msg, "<134>single message without newline")
	}

	_, err = readSyslogMessage(reader)
	if !errors.Is(err, io.EOF) {
		t.Fatalf("expected io.EOF on subsequent read, got: %v", err)
	}
}

func TestReadSyslogMessage_OctetCountingFollowedByEOF(t *testing.T) {
	payload := "<165>hello world"
	reader := bufio.NewReader(strings.NewReader("16 " + payload))

	msg, err := readSyslogMessage(reader)
	if err != nil || msg != payload {
		t.Fatalf("msg = (%q, %v), want (%q, nil)", msg, err, payload)
	}

	_, err = readSyslogMessage(reader)
	if !errors.Is(err, io.EOF) {
		t.Fatalf("expected io.EOF after octet-counted frame, got: %v", err)
	}
}

type timeoutReader struct{}

type fakeTimeoutErr struct{}

func (fakeTimeoutErr) Error() string   { return "i/o timeout" }
func (fakeTimeoutErr) Timeout() bool   { return true }
func (fakeTimeoutErr) Temporary() bool { return true }

func (timeoutReader) Read([]byte) (int, error) {
	return 0, fakeTimeoutErr{}
}

func TestReadSyslogMessage_TimeoutPreservesNetError(t *testing.T) {
	reader := bufio.NewReader(timeoutReader{})
	_, err := readSyslogMessage(reader)
	var netErr net.Error
	if !errors.As(err, &netErr) || !netErr.Timeout() {
		t.Fatalf("expected net.Error timeout, got: %v", err)
	}
}

func TestReadLoop_CleanTCPCloseDeliversAllMessages(t *testing.T) {
	tmpFile, err := os.CreateTemp("", "syslog-test-*.log")
	if err != nil {
		t.Fatalf("CreateTemp failed: %v", err)
	}
	logPath := tmpFile.Name()
	_ = tmpFile.Close()
	defer func() { _ = os.Remove(logPath) }()
	utils.InitLogger(logPath)

	client, server := net.Pipe()
	defer server.Close()

	go func() {
		defer client.Close()
		_, _ = client.Write([]byte("<34>msg-one\n<34>msg-two"))
	}()

	inst := &syslogInstance{DataType: "syslog"}
	msgCh := make(chan models.MSGDS, 4)

	done := make(chan struct{})
	go func() {
		defer close(done)
		inst.readLoop(context.Background(), bufio.NewReader(server), "192.0.2.10", msgCh, nil)
	}()

	select {
	case <-done:
	case <-time.After(3 * time.Second):
		t.Fatal("readLoop did not exit after peer closed connection")
	}
	close(msgCh)

	var got []string
	for m := range msgCh {
		got = append(got, m.Message)
	}
	if len(got) != 2 || got[0] != "<34>msg-one\n" || got[1] != "<34>msg-two" {
		t.Fatalf("received messages = %v, want [<34>msg-one\\n <34>msg-two]", got)
	}

	logBytes, err := os.ReadFile(logPath)
	if err == nil {
		logText := string(logBytes)
		if strings.Contains(logText, "ERROR") {
			t.Fatalf("expected zero ERROR logs on clean TCP EOF, got:\n%s", logText)
		}
		if !strings.Contains(logText, "TCP connection closed by 192.0.2.10") {
			t.Fatalf("expected clean close INFO log, got:\n%s", logText)
		}
	}
}
