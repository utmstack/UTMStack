package crypto

import (
	"testing"

	"github.com/AtlasInsideCorp/AtlasInsideAES"
	"github.com/utmstack/UTMStack/plugins/modules-config/config"
)

const testAESKey = "0123456789abcdef0123456789abcdef"

func TestDecryptModuleGroup_SocAICustomHeadersPlaintextEmptyJSON(t *testing.T) {
	group := &config.ModuleGroup{
		Id: 1,
		ModuleGroupConfigurations: []*config.Configuration{
			{
				ConfKey:      confKeySocAICustomHeaders,
				ConfDataType: "password",
				ConfValue:    "{}",
			},
		},
	}

	if err := DecryptModuleGroup("SOC_AI", group, testAESKey); err != nil {
		t.Fatalf("expected plaintext '{}' customHeaders to skip decryption, got error: %v", err)
	}
	if got := group.ModuleGroupConfigurations[0].ConfValue; got != "{}" {
		t.Fatalf("expected ConfValue '{}', got %q", got)
	}
}

func TestDecryptModuleGroup_SocAICustomHeadersLegacyPlaintextJSON(t *testing.T) {
	raw := `{"Authorization":"Bearer legacy-test-value"}`
	group := &config.ModuleGroup{
		Id: 1,
		ModuleGroupConfigurations: []*config.Configuration{
			{
				ConfKey:      confKeySocAICustomHeaders,
				ConfDataType: "password",
				ConfValue:    raw,
			},
		},
	}

	if err := DecryptModuleGroup("SOC_AI", group, testAESKey); err != nil {
		t.Fatalf("expected legacy plaintext JSON customHeaders to skip decryption, got error: %v", err)
	}
	if got := group.ModuleGroupConfigurations[0].ConfValue; got != raw {
		t.Fatalf("expected ConfValue %q, got %q", raw, got)
	}
}

func TestDecryptModuleGroup_SocAICustomHeadersEncryptedRoundTrip(t *testing.T) {
	plain := `{"Authorization":"Bearer encrypted-test-value"}`
	cipherText, err := AtlasInsideAES.AESEncrypt(plain, []byte(testAESKey))
	if err != nil {
		t.Fatalf("AESEncrypt failed: %v", err)
	}

	group := &config.ModuleGroup{
		Id: 1,
		ModuleGroupConfigurations: []*config.Configuration{
			{
				ConfKey:      confKeySocAICustomHeaders,
				ConfDataType: "password",
				ConfValue:    cipherText,
			},
		},
	}

	if err := DecryptModuleGroup("SOC_AI", group, testAESKey); err != nil {
		t.Fatalf("expected encrypted customHeaders to decrypt, got error: %v", err)
	}
	if got := group.ModuleGroupConfigurations[0].ConfValue; got != plain {
		t.Fatalf("expected decrypted %q, got %q", plain, got)
	}
}

func TestDecryptModuleGroup_MalformedCiphertextStillFailsClosed(t *testing.T) {
	cases := []struct {
		name  string
		key   string
		value string
	}{
		{name: "malformed on customHeaders", key: confKeySocAICustomHeaders, value: "{invalid-json"},
		{name: "short garbage on customHeaders", key: confKeySocAICustomHeaders, value: "ab"},
		{name: "empty json on other password key", key: "office365_client_secret", value: "{}"},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			group := &config.ModuleGroup{
				Id: 1,
				ModuleGroupConfigurations: []*config.Configuration{
					{
						ConfKey:      tc.key,
						ConfDataType: "password",
						ConfValue:    tc.value,
					},
				},
			}
			if err := DecryptModuleGroup("SOC_AI", group, testAESKey); err == nil {
				t.Fatalf("expected decryption error for %s (%q), got nil", tc.key, tc.value)
			}
		})
	}
}

func TestDecryptModuleGroup_EmptyPasswordSkipped(t *testing.T) {
	group := &config.ModuleGroup{
		Id: 1,
		ModuleGroupConfigurations: []*config.Configuration{
			{
				ConfKey:      confKeySocAICustomHeaders,
				ConfDataType: "password",
				ConfValue:    "",
			},
		},
	}
	if err := DecryptModuleGroup("SOC_AI", group, testAESKey); err != nil {
		t.Fatalf("expected empty password to skip cleanly, got: %v", err)
	}
}
