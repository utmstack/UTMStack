package upgrade

import (
	"reflect"
	"testing"
)

func TestStoredPlaintext(t *testing.T) {
	for _, dt := range []string{"text", "list", "select", ""} {
		if !storedPlaintext(dt) {
			t.Fatalf("storedPlaintext(%q) = false, want true", dt)
		}
	}
	for _, dt := range []string{"password", "file"} {
		if storedPlaintext(dt) {
			t.Fatalf("storedPlaintext(%q) = true, want false", dt)
		}
	}
}

func TestV11ValueNeedsEncryption(t *testing.T) {
	cases := []struct {
		vendor   string
		key      string
		dataType string
		want     bool
	}{
		{"azure", "eventHubConnection", "text", true},
		{"azure", "storageConnection", "text", true},
		{"azure", "consumerGroup", "text", false},
		{"azure", "storageContainer", "text", false},
		{"aws", "aws_secret_access_key", "password", false},
		{"gcp", "jsonKey", "file", false},
		{"o365", "office365_client_secret", "password", false},
		{"bitdefender", "connectionKey", "password", false},
		{"crowdstrike", "crowdstrike_client_secret", "password", false},
		{"sophos", "sophos_x_api_key", "password", false},
		{"aws", "aws_access_key_id", "text", false},
		{"o365", "office365_cloud_environment", "select", false},
	}
	for _, c := range cases {
		if got := v11ValueNeedsEncryption(c.vendor, c.key, c.dataType); got != c.want {
			t.Errorf("v11ValueNeedsEncryption(%s, %s, %s) = %v, want %v", c.vendor, c.key, c.dataType, got, c.want)
		}
	}
}

func azureRows() []v11ModuleGroupConf {
	return []v11ModuleGroupConf{
		{Key: "eventHubConnection", Value: "Endpoint=sb://ns.servicebus.windows.net/;SharedAccessKeyName=Root;SharedAccessKey=abc123", DataType: "text"},
		{Key: "consumerGroup", Value: "$Default", DataType: "text"},
		{Key: "storageContainer", Value: "alerts", DataType: "text"},
		{Key: "storageConnection", Value: "DefaultEndpointsProtocol=https;AccountName=acc;AccountKey=xyz789==", DataType: "text"},
	}
}

func TestBuildGroupConfigEncryptsOnlyAzurePlaintextSecrets(t *testing.T) {
	got, err := buildGroupConfig("azure", "unit-key", azureRows())
	if err != nil {
		t.Fatalf("buildGroupConfig: %v", err)
	}
	wantEventHub, _ := encryptFieldValue("unit-key", "Endpoint=sb://ns.servicebus.windows.net/;SharedAccessKeyName=Root;SharedAccessKey=abc123")
	wantStorage, _ := encryptFieldValue("unit-key", "DefaultEndpointsProtocol=https;AccountName=acc;AccountKey=xyz789==")
	want := map[string]string{
		"eventHubConnection": wantEventHub,
		"consumerGroup":      "$Default",
		"storageContainer":   "alerts",
		"storageConnection":  wantStorage,
	}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("config mismatch\ngot:  %v\nwant: %v", got, want)
	}
}

func TestBuildGroupConfigPassesCiphertextVendorsThrough(t *testing.T) {
	ciphertext := "fake-v11-ciphertext-that-stays-put"
	vendors := map[string][]v11ModuleGroupConf{
		"aws": {
			{Key: "aws_access_key_id", Value: "AKIAIOSFODNN7EXAMPLE", DataType: "text"},
			{Key: "aws_default_region", Value: "us-east-1", DataType: "text"},
			{Key: "aws_secret_access_key", Value: ciphertext, DataType: "password"},
			{Key: "aws_log_group_name", Value: "logs", DataType: "text"},
		},
		"gcp": {
			{Key: "jsonKey", Value: ciphertext, DataType: "file"},
			{Key: "projectId", Value: "proj", DataType: "text"},
			{Key: "subscription", Value: "sub", DataType: "text"},
			{Key: "topic", Value: "topic", DataType: "text"},
		},
		"o365": {
			{Key: "office365_client_id", Value: "client-id", DataType: "text"},
			{Key: "office365_client_secret", Value: ciphertext, DataType: "password"},
			{Key: "office365_tenant_id", Value: "tenant", DataType: "text"},
			{Key: "office365_cloud_environment", Value: "Global", DataType: "select"},
		},
		"bitdefender": {
			{Key: "connectionKey", Value: ciphertext, DataType: "password"},
			{Key: "accessUrl", Value: "https://sdf.cloud", DataType: "text"},
			{Key: "utmPublicIP", Value: "1.2.3.4", DataType: "text"},
			{Key: "companyIds", Value: "1,2", DataType: "list"},
		},
		"crowdstrike": {
			{Key: "crowdstrike_client_id", Value: "id", DataType: "text"},
			{Key: "crowdstrike_client_secret", Value: ciphertext, DataType: "password"},
			{Key: "crowdstrike_cloud_region_url", Value: "https://api.crowdstrike.com", DataType: "text"},
			{Key: "crowdstrike_app_name", Value: "utmstack", DataType: "text"},
		},
		"sophos": {
			{Key: "sophos_client_id", Value: "id", DataType: "text"},
			{Key: "sophos_x_api_key", Value: ciphertext, DataType: "password"},
		},
	}
	for vendor, rows := range vendors {
		got, err := buildGroupConfig(vendor, "unit-key", rows)
		if err != nil {
			t.Fatalf("%s: buildGroupConfig: %v", vendor, err)
		}
		want := map[string]string{}
		for _, r := range rows {
			want[r.Key] = r.Value
		}
		if !reflect.DeepEqual(got, want) {
			t.Errorf("%s: values changed\n got:  %v\n want: %v", vendor, got, want)
		}
	}
}

func TestBuildGroupConfigNonAzureByteIdenticalToLegacy(t *testing.T) {
	legacyBuildGroupConfig := func(rows []v11ModuleGroupConf) map[string]string {
		m := map[string]string{}
		for _, r := range rows {
			if r.Key == "" || r.Value == "" {
				continue
			}
			m[r.Key] = r.Value
		}
		return m
	}
	vendors := map[string][]v11ModuleGroupConf{
		"aws": {
			{Key: "aws_access_key_id", Value: "AKIAIOSFODNN7EXAMPLE", DataType: "text"},
			{Key: "aws_secret_access_key", Value: "dGVzdA==", DataType: "password"},
			{Key: "", Value: "orphan", DataType: "text"},
			{Key: "aws_log_group_name", Value: "", DataType: "text"},
		},
		"gcp": {
			{Key: "jsonKey", Value: "dGVzdA==", DataType: "file"},
			{Key: "projectId", Value: "proj", DataType: "text"},
		},
		"sophos": {
			{Key: "sophos_client_id", Value: "id", DataType: "text"},
			{Key: "sophos_x_api_key", Value: "dGVzdA==", DataType: "password"},
		},
	}
	for vendor, rows := range vendors {
		got, err := buildGroupConfig(vendor, "unit-key", rows)
		if err != nil {
			t.Fatalf("%s: %v", vendor, err)
		}
		want := legacyBuildGroupConfig(rows)
		if !reflect.DeepEqual(got, want) {
			t.Errorf("%s: output differs from pre-fix algorithm\n got:  %v\n want: %v", vendor, got, want)
		}
	}
}

func TestBuildGroupConfigRequiresKeyForEncryption(t *testing.T) {
	if _, err := buildGroupConfig("azure", "", azureRows()); err == nil {
		t.Fatal("expected error when ENCRYPTION_KEY is empty and a plaintext secret needs encryption")
	}
}
