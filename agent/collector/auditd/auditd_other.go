//go:build !linux
// +build !linux

package auditd

import (
	"context"

	"github.com/utmstack/go-sdk/v2/plugins"
	"github.com/utmstack/UTMStack/agent/utils"
)

// AuditdCollector is a no-op stub for non-Linux platforms
type AuditdCollector struct{}

// New creates a new AuditdCollector (no-op on non-Linux)
func New() *AuditdCollector {
	return &AuditdCollector{}
}

// Name returns the collector name
func (a *AuditdCollector) Name() string {
	return "auditd"
}

// Start is a no-op on non-Linux platforms
func (a *AuditdCollector) Start(ctx context.Context, enqueue func(*plugins.Log) error) {
	utils.Logger.Info("auditd collector not supported on this platform, skipping")
}

// Stop is a no-op on non-Linux platforms
func (a *AuditdCollector) Stop() {}

// IsTailing always returns false on non-Linux platforms.
func IsTailing() bool {
	return false
}
