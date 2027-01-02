package utils

import (
	"testing"

	"github.com/google/uuid"
)

func TestDecryptAESRejectsMismatchedUUIDWithoutPanic(t *testing.T) {
	const (
		baseKey   = "test-build-secret"
		plaintext = "8f456cb1-0465-4e0c-9f21-6c8b6826bc03"
	)
	enc, err := EncryptAES(plaintext, baseKey, uuid.NewString())
	if err != nil {
		t.Fatalf("EncryptAES() error = %v", err)
	}

	for i := 0; i < 64; i++ {
		wrongUUID := uuid.NewString()
		got, err := DecryptAES(enc, baseKey, wrongUUID)
		if err == nil {
			t.Fatalf("iteration %d: DecryptAES with wrong UUID succeeded with %q, want error", i, got)
		}
	}
}
