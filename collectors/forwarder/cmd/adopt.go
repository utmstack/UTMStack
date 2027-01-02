package cmd

import (
	"fmt"
	"io"
	"os"
	"path/filepath"

	"github.com/spf13/cobra"
	"github.com/utmstack/UTMStack/collectors/forwarder/config"
	"github.com/utmstack/UTMStack/collectors/forwarder/serv"
	"github.com/utmstack/UTMStack/collectors/forwarder/updates"
	"github.com/utmstack/UTMStack/collectors/forwarder/upstream"
	"github.com/utmstack/UTMStack/collectors/forwarder/utils"
	"github.com/utmstack/UTMStack/shared/fs"
)

// agentConfig mirrors the agent's config.yml, whose key is encrypted with the
// same REPLACE_KEY and per-install UUID scheme the forwarder uses.
type agentConfig struct {
	Server             string `yaml:"server"`
	AgentID            uint   `yaml:"agent-id"`
	AgentKey           string `yaml:"agent-key"`
	SkipCertValidation bool   `yaml:"insecure"`
	NoRemoteControl    bool   `yaml:"no-remote-control"`
}

var adoptCmd = &cobra.Command{
	Use:   "adopt <agent_dir>",
	Short: "Install the forwarder using the credentials of the UTMStack agent in <agent_dir>",
	Long: `Takes over the syslog/netflow listeners an older UTMStack agent ran in-process.
The agent's own credentials enrol the forwarder, and the agent's
log-collector-config.json is carried over, so the same ports keep listening.
Safe to run again: it does nothing if the service is already installed.`,
	Args:         cobra.ExactArgs(1),
	SilenceUsage: true,
	RunE: func(cmd *cobra.Command, args []string) error {
		lock, err := config.AcquireInstallLock()
		if err != nil {
			return err
		}
		defer config.ReleaseInstallLock(lock)

		if installed, err := utils.CheckIfServiceIsInstalled(config.ServiceName); err != nil {
			return fmt.Errorf("error checking if service is installed: %v", err)
		} else if installed {
			fmt.Println("UTMStackForwarder is already installed")
			return nil
		}

		agentDir := args[0]
		var ac agentConfig
		if err := fs.ReadYAML(filepath.Join(agentDir, "config.yml"), &ac); err != nil {
			return fmt.Errorf("error reading agent config: %v", err)
		}
		var id config.InstallationUUID
		if err := fs.ReadYAML(filepath.Join(agentDir, "uuid.yml"), &id); err != nil {
			return fmt.Errorf("error reading agent uuid: %v", err)
		}
		agentKey, err := utils.DecryptAES(ac.AgentKey, config.REPLACE_KEY, id.UUID)
		if err != nil {
			return fmt.Errorf("error decrypting agent key: %v", err)
		}

		cnf := &config.Config{
			Server:             ac.Server,
			SkipCertValidation: ac.SkipCertValidation,
			NoRemoteControl:    ac.NoRemoteControl,
		}

		if err := utils.ArePortsReachable(cnf.Server, config.AgentManagerPort, config.LogAuthProxyPort); err != nil {
			return fmt.Errorf("error trying to connect to server: %v", err)
		}
		if err := updates.DownloadVersion(cnf.Server, cnf.SkipCertValidation); err != nil {
			return fmt.Errorf("error downloading version info: %v", err)
		}
		if err := carryOverIntegrations(filepath.Join(agentDir, "log-collector-config.json")); err != nil {
			return fmt.Errorf("error carrying over integrations: %v", err)
		}
		if err := upstream.RegisterCollectorAsAgent(cnf, ac.AgentID, agentKey); err != nil {
			return fmt.Errorf("error registering collector: %v", err)
		}
		if err := config.SaveConfig(cnf); err != nil {
			return fmt.Errorf("error saving config: %v", err)
		}
		if err := serv.InstallServiceE(); err != nil {
			return err
		}
		fmt.Println("UTMStackForwarder service installed correctly")
		return nil
	},
}

// carryOverIntegrations copies the agent's integrations file next to the
// forwarder, unless the forwarder already has one of its own.
func carryOverIntegrations(src string) error {
	if !fs.Exists(src) || fs.Exists(config.CollectorFileName) {
		return nil
	}
	in, err := os.Open(src)
	if err != nil {
		return err
	}
	defer in.Close()
	out, err := os.OpenFile(config.CollectorFileName, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0644)
	if err != nil {
		return err
	}
	if _, err := io.Copy(out, in); err != nil {
		out.Close()
		return err
	}
	return out.Close()
}

func init() {
	rootCmd.AddCommand(adoptCmd)
}
