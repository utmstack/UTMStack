package upstream

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"strconv"

	"github.com/utmstack/UTMStack/collectors/forwarder/config"
	"github.com/utmstack/UTMStack/collectors/forwarder/utils"
	"google.golang.org/grpc/metadata"
)

func RegisterCollector(cnf *config.Config, UTMKey string) error {
	return register(cnf, "connection-key", UTMKey)
}

// RegisterCollectorAsAgent enrols the forwarder with the credentials of the
// UTMStack agent installed on the same host, so a forwarder taking over from
// that agent's legacy syslog listeners needs no connection key.
func RegisterCollectorAsAgent(cnf *config.Config, agentID uint, agentKey string) error {
	return register(cnf, "key", agentKey, "id", strconv.FormatUint(uint64(agentID), 10), "type", "agent")
}

func register(cnf *config.Config, authKV ...string) error {
	connection, err := GetAgentManagerConnection(cnf)
	if err != nil {
		return fmt.Errorf("error connecting to Agent Manager: %v", err)
	}

	client := NewCollectorServiceClient(connection)
	ctx, cancel := context.WithCancel(context.Background())
	ctx = metadata.AppendToOutgoingContext(ctx, authKV...)
	defer cancel()

	ip, err := utils.GetIPAddress()
	if err != nil {
		return fmt.Errorf("error getting ip address: %v", err)
	}

	osInfo, err := utils.GetOsInfo()
	if err != nil {
		return fmt.Errorf("error getting os info: %v", err)
	}

	var v struct {
		Version string `json:"version"`
	}
	data, err := os.ReadFile(config.VersionPath)
	if err != nil {
		return fmt.Errorf("error reading version file: %v", err)
	}
	if err := json.Unmarshal(data, &v); err != nil {
		return fmt.Errorf("error parsing version file: %v", err)
	}

	request := &RegisterRequest{
		Ip:              ip,
		Hostname:        osInfo.Hostname,
		Version:         v.Version,
		Collector:       CollectorModule_FORWARDER,
		NoRemoteControl: cnf.NoRemoteControl,
	}

	response, err := client.RegisterCollector(ctx, request)
	if err != nil {
		return fmt.Errorf("failed to register collector: %v", err)
	}

	cnf.CollectorID = uint(response.Id)
	cnf.CollectorKey = response.Key

	utils.Logger.LogF(100, "Collector registered with ID: %v", cnf.CollectorID)

	return nil
}
