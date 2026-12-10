package upgrade

import (
	"encoding/base64"
	"testing"
)

const (
	vectorKey       = "vector-test-key-2024"
	vectorPlain     = "NOT-A-REAL-VALUE example-connection-string"
	vectorCiphertxt = "Qy5Qw2UeQzF0p4m9Eq9kJrsQWuEAeTTL6jR/lKEYy6FFywk7y6TWQLtJ5s4CywlI"
)

func TestEncryptFieldValueMatchesV12Vector(t *testing.T) {
	got, err := encryptFieldValue(vectorKey, vectorPlain)
	if err != nil {
		t.Fatalf("encryptFieldValue: %v", err)
	}
	if got != vectorCiphertxt {
		t.Fatalf("ciphertext differs from v12 backend vector\n got: %s\nwant: %s", got, vectorCiphertxt)
	}
}

func TestEncryptDecryptRoundTrip(t *testing.T) {
	for _, plain := range []string{"UseMyStorageKey==", "short", "a b c d e f g h i j k l m n o p", ""} {
		enc, err := encryptFieldValue("round-trip-key", plain)
		if err != nil {
			t.Fatalf("encryptFieldValue(%q): %v", plain, err)
		}
		dec, err := decryptFieldValue("round-trip-key", enc)
		if err != nil {
			t.Fatalf("decryptFieldValue(%q): %v", plain, err)
		}
		if dec != plain {
			t.Fatalf("round trip: got %q, want %q", dec, plain)
		}
	}
}

func TestEncryptFieldValueEmptyKey(t *testing.T) {
	if _, err := encryptFieldValue("", "x"); err == nil {
		t.Fatal("expected error for empty key, got nil")
	}
}

func TestDecryptFieldValueRejectsMalformed(t *testing.T) {
	key := "malformed-key"
	cases := map[string]string{
		"not full blocks":    base64.StdEncoding.EncodeToString(make([]byte, 15)),
		"zero padding byte":  base64.StdEncoding.EncodeToString(append(make([]byte, 15), 0)),
		"overlong padding":   base64.StdEncoding.EncodeToString(append(make([]byte, 15), 17)),
		"mismatched padding": base64.StdEncoding.EncodeToString(append(make([]byte, 15), 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 2)),
	}
	for name, src := range cases {
		if got, err := decryptFieldValue(key, src); err == nil {
			t.Errorf("%s: expected error, got %q", name, got)
		}
	}
	if _, err := decryptFieldValue(key, "not-base64!!!"); err == nil {
		t.Error("non-base64 input must return an error")
	}
}
