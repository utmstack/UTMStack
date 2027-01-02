package utils

import (
	"testing"

	"github.com/google/uuid"
)

func TestDecryptAESRoundTrip(t *testing.T) {
	const (
		baseKey   = "test-build-secret"
		plaintext = "8f456cb1-0465-4e0c-9f21-6c8b6826bc03"
	)
	installUUID := uuid.NewString()

	enc, err := EncryptAES(plaintext, baseKey, installUUID)
	if err != nil {
		t.Fatalf("EncryptAES() error = %v", err)
	}
	got, err := DecryptAES(enc, baseKey, installUUID)
	if err != nil {
		t.Fatalf("DecryptAES() error = %v", err)
	}
	if got != plaintext {
		t.Fatalf("DecryptAES() = %q, want %q", got, plaintext)
	}
}

func TestDecryptAESRejectsMismatchedUUIDWithoutPanic(t *testing.T) {
	const (
		baseKey   = "test-build-secret"
		plaintext = "8f456cb1-0465-4e0c-9f21-6c8b6826bc03"
	)
	enc, err := EncryptAES(plaintext, baseKey, uuid.NewString())
	if err != nil {
		t.Fatalf("EncryptAES() error = %v", err)
	}

	// Test many wrong UUIDs to exercise both the AtlasInsideAES PKCS5Trimming
	// panic path (~81%) and the silent non-printable garbage path (~19%).
	for i := 0; i < 64; i++ {
		wrongUUID := uuid.NewString()
		got, err := DecryptAES(enc, baseKey, wrongUUID)
		if err == nil {
			t.Fatalf("iteration %d: DecryptAES with wrong UUID succeeded with %q, want error", i, got)
		}
	}
}

func TestGenerateKeyByUUIDRejectsEmptyBaseKey(t *testing.T) {
	if _, err := GenerateKeyByUUID("", uuid.NewString()); err == nil {
		t.Fatal("GenerateKeyByUUID with empty baseKey succeeded, want error")
	}
}
