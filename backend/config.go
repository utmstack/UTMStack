package main

import (
	"time"

	"github.com/utmstack/utmstack/backend/pkg/env"
)

type config struct {
	// Server
	appPort    int
	devMode    bool
	serverName string
	jwtIssuer  string

	// JWT
	jwtSecret string

	// Postgres
	dbHost     string
	dbPort     int
	dbName     string
	dbUser     string
	dbPass     string
	dbLogLevel string
	dbAgent    string // second database on the same Postgres (agentmanager)

	// v11 -> v12 upgrade
	integrationsDir string
	rulesDir        string
	systemRulesDir  string
	engineDir       string
	filtersDir      string
	versionOldFile  string

	// Secrets
	internalKey   string
	internalCIDRs string
	encryptionKey string

	// Trusted reverse proxy (ACC-F11): the Swarm service whose own nginx is
	// the only thing that ever connects to this backend directly. Resolved by
	// name, not by a CIDR, so trust stays pinned to that one service.
	trustedProxyHost    string
	trustedProxyRefresh time.Duration

	// gRPC: agent manager
	grpcAgentManagerHost string
	grpcAgentManagerPort int

	// gRPC: event processor
	eventProcessorHost string
	eventProcessorPort int

	// SOC AI
	socAIBaseURL   string
	aiRequestLimit int

	// Playground plugin
	playgroundBaseURL string

	// Uploads (avatars, etc.)
	uploadDir string

	// Features
	tfaEnabled bool

	// MCP (Model Context Protocol) — exposes the backend usecases to MCP-aware
	// AI clients at /api/v1/mcp. Auth/permissions/audit reuse the REST stack.
	mcpEnabled bool
	mcpVersion string

	// Data Retention Enabled
	dataRetentionEnabled bool
	coldStorageRetention bool
}

func loadConfig() *config {
	return &config{
		appPort:    env.Int("APP_PORT", 8080, false),
		devMode:    env.Bool("DEV_MODE", false),
		serverName: env.String("SERVER_NAME", "v11dev", false),
		jwtIssuer:  env.String("JWT_ISSUER", "", false),

		jwtSecret: env.String("JWT_SECRET", "", false),

		dbHost:     env.String("DB_HOST", "localhost", false),
		dbPort:     env.Int("DB_PORT", 5432, false),
		dbName:     env.String("DB_NAME", "utmstack", false),
		dbUser:     env.String("DB_USER", "postgres", false),
		dbPass:     env.String("DB_PASS", "", false),
		dbLogLevel: env.String("DB_LOG_LEVEL", "silent", false),
		dbAgent:    env.String("DB_NAME_AGENT", "agentmanager", false),

		integrationsDir: env.String("INTEGRATIONS_CONFIG_DIR", "/workdir/pipeline", false),
		rulesDir:        env.String("EVENT_PROCESSING_RULES_DIR", "/workdir/rules", false),
		systemRulesDir:  env.String("EVENT_PROCESSING_RULES_SRC_DIR", "/utmstack/rules", false),
		engineDir:       env.String("EVENT_PROCESSING_PIPELINE_DIR", "/workdir/pipeline", false),
		filtersDir:      env.String("EVENT_PROCESSING_PIPELINES_DIR", "/workdir/pipeline/filters", false),
		versionOldFile:  env.String("VERSION_OLD_FILE", "/updates/version-old.json", false),

		internalKey:   env.String("INTERNAL_KEY", "", false),
		internalCIDRs: env.String("INTERNAL_KEY_ALLOWED_CIDRS", "", false),
		encryptionKey: env.String("ENCRYPTION_KEY", "", false),

		trustedProxyHost:    env.String("TRUSTED_PROXY_HOST", "frontend", false),
		trustedProxyRefresh: time.Duration(env.Int("TRUSTED_PROXY_REFRESH_SECONDS", 30, false)) * time.Second,

		grpcAgentManagerHost: env.String("GRPC_AGENT_MANAGER_HOST", "agentmanager", false),
		grpcAgentManagerPort: env.Int("GRPC_AGENT_MANAGER_PORT", 9000, false),

		eventProcessorHost: env.String("EVENT_PROCESSOR_HOST", "event-processor-manager", false),
		eventProcessorPort: env.Int("EVENT_PROCESSOR_PORT", 9002, false),

		socAIBaseURL:   env.String("SOC_AI_BASE_URL", "", false),
		aiRequestLimit: env.Int("APP_AI_REQUEST_LIMIT", -1, false),

		playgroundBaseURL: env.String("PLAYGROUND_BASE_URL", "", false),

		uploadDir: env.String("UPLOAD_DIR", "/workdir/uploads", false),

		tfaEnabled: env.Bool("APP_TFA_ENABLED", true),

		mcpEnabled: env.Bool("MCP_ENABLED", true),

		mcpVersion: env.String("MCP_SERVER_VERSION", "v1", false),

		dataRetentionEnabled: env.Bool("DATA_RETENTION_ENABLED", true),
		coldStorageRetention: env.Bool("CLICKHOUSE_LOCAL_COLDSTORAGE", false),
	}
}
