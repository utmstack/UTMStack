package cmd

import (
	"github.com/spf13/cobra"
	"github.com/utmstack/UTMStack/collectors/forwarder/serv"
)

// run is invoked directly by the OS service manager (Windows SCM, systemd,
// launchd). It must call serv.RunService immediately without spawning external
// helper commands like `sc query` or `systemctl status`: on Windows, delaying
// StartServiceCtrlDispatcher during boot triggers Event ID 7009 (service start
// timeout), and on Linux `systemctl status` fails when the unit is inactive.
var runCmd = &cobra.Command{
	Use:   "run",
	Short: "Run the UTMStackForwarder service",
	Args:  cobra.NoArgs,
	Run: func(cmd *cobra.Command, args []string) {
		serv.RunService()
	},
}

func init() {
	rootCmd.AddCommand(runCmd)
}
