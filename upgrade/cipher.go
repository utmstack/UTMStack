package upgrade

import (
	"bytes"
	"crypto/aes"
	"crypto/cipher"
	"crypto/sha1"
	"encoding/base64"
	"errors"

	"golang.org/x/crypto/pbkdf2"
)

// Byte-identical to backend/pkg/secret and integrations/shared/crypto:
// PBKDF2-HMAC-SHA1(65536) key/IV derived from SHA1(ENCRYPTION_KEY),
// AES-CBC with PKCS5, base64 std output. Inlined here because upgrade is
// a separate module and cannot import either.
const (
	cipherIterations = 65536
	cipherKeyLength  = 16
	cipherSaltLength = 16
)

func deriveCipherKey(key string) (block cipher.Block, iv []byte, err error) {
	h := sha1.New()
	h.Write([]byte(key))
	salt := h.Sum(nil)
	keyEnc := pbkdf2.Key([]byte(key), salt, cipherIterations, cipherKeyLength, sha1.New)
	block, err = aes.NewCipher(keyEnc)
	return block, salt[:cipherSaltLength], err
}

func encryptFieldValue(key, src string) (string, error) {
	if key == "" {
		return "", errors.New("empty encryption key")
	}
	if src == "" {
		return "", nil
	}
	block, iv, err := deriveCipherKey(key)
	if err != nil {
		return "", err
	}
	content := pkcs5Pad([]byte(src), block.BlockSize())
	out := make([]byte, len(content))
	cipher.NewCBCEncrypter(block, iv).CryptBlocks(out, content)
	return base64.StdEncoding.EncodeToString(out), nil
}

func decryptFieldValue(key, src string) (string, error) {
	if key == "" {
		return "", errors.New("empty encryption key")
	}
	if src == "" {
		return "", nil
	}
	enc, err := base64.StdEncoding.DecodeString(src)
	if err != nil {
		return "", err
	}
	block, iv, err := deriveCipherKey(key)
	if err != nil {
		return "", err
	}
	if len(enc) == 0 || len(enc)%block.BlockSize() != 0 {
		return "", errors.New("ciphertext is not a whole number of AES blocks")
	}
	out := make([]byte, len(enc))
	cipher.NewCBCDecrypter(block, iv).CryptBlocks(out, enc)
	unpadded, err := pkcs5Unpad(out)
	if err != nil {
		return "", err
	}
	return string(unpadded), nil
}

func pkcs5Pad(data []byte, blockSize int) []byte {
	padding := blockSize - len(data)%blockSize
	return append(data, bytes.Repeat([]byte{byte(padding)}, padding)...)
}

func pkcs5Unpad(data []byte) ([]byte, error) {
	if len(data) == 0 {
		return nil, errors.New("empty padded data")
	}
	padding := int(data[len(data)-1])
	if padding == 0 || padding > len(data) || padding > 16 {
		return nil, errors.New("invalid PKCS5 padding")
	}
	for i := len(data) - padding; i < len(data); i++ {
		if data[i] != byte(padding) {
			return nil, errors.New("invalid PKCS5 padding")
		}
	}
	return data[:len(data)-padding], nil
}
