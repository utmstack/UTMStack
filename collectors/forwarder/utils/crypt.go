package utils

import (
	"encoding/base64"
	"fmt"

	aesCrypt "github.com/AtlasInsideCorp/AtlasInsideAES"
)

// GenerateKeyByUUID generates an AES key from baseKey and uuid.
func GenerateKeyByUUID(baseKey string, uuid string) ([]byte, error) {
	if baseKey == "" {
		return nil, fmt.Errorf("the forwarder at-rest key material is not configured in this build")
	}
	data := []byte(baseKey + uuid)
	base64Key := base64.StdEncoding.EncodeToString(data)
	return []byte(base64Key), nil
}

// EncryptAES encrypts plaintext using AES with a key derived from baseKey and uuid.
func EncryptAES(plaintext, baseKey, uuid string) (string, error) {
	key, err := GenerateKeyByUUID(baseKey, uuid)
	if err != nil {
		return "", fmt.Errorf("error generating key: %v", err)
	}
	encrypted, err := aesCrypt.AESEncrypt(plaintext, key)
	if err != nil {
		return "", fmt.Errorf("error encrypting: %v", err)
	}
	return encrypted, nil
}

// DecryptAES decrypts ciphertext using AES with a key derived from baseKey and uuid.
// AtlasInsideAES uses unauthenticated AES-CBC and slices PKCS5 padding without
// bounds checks, so a mismatched UUID can either panic or silently return
// binary garbage. Recover from padding panics and reject non-printable output
// so callers fail fast instead of sending corrupted credentials over gRPC.
func DecryptAES(ciphertext, baseKey, uuid string) (decrypted string, err error) {
	key, err := GenerateKeyByUUID(baseKey, uuid)
	if err != nil {
		return "", fmt.Errorf("error generating key: %v", err)
	}
	defer func() {
		if r := recover(); r != nil {
			decrypted = ""
			err = fmt.Errorf("error decrypting: corrupted ciphertext or mismatched uuid (%v)", r)
		}
	}()
	decrypted, err = aesCrypt.AESDecrypt(ciphertext, key)
	if err != nil {
		return "", fmt.Errorf("error decrypting: %v", err)
	}
	if !isPrintableCredential(decrypted) {
		return "", fmt.Errorf("error decrypting: decrypted value contains invalid characters (uuid file may not match config file)")
	}
	return decrypted, nil
}

func isPrintableCredential(s string) bool {
	if len(s) == 0 {
		return false
	}
	for i := 0; i < len(s); i++ {
		if s[i] < 0x21 || s[i] > 0x7e {
			return false
		}
	}
	return true
}
