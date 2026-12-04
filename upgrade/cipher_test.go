package upgrade

import (
	"testing"
)

const (
	vectorKey       = "vector-test-key-2024"
	vectorPlain     = "azure-connection-string: Endpoint=sb://utm-ns.servicebus.windows.net/SharedAccessKeyName=RootManageSharedAccessKey;SharedAccessKey=AbCdEf123456"
	vectorCiphertxt = "U+hxFcgUuspUPg2rQb+UPCetshTslCHcq/0hxHr7jsiB2hOvTZzWuK7sz2bSt89WyCsFAb0ly0J8InYxVHsOeqbeCn78D1FXGvkpRNKpAVQFnEXNNx6ZoNTrY6cD/LRqvmulrNVD4Y4WkjuDjROPl0G/AJCi5nHTC+AdLPLQSGi1q0hHLt3nghAaBKNMSOrH"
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
