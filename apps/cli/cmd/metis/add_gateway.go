package main

import "github.com/spf13/cobra"

func newAddGatewayCommand() *cobra.Command {
	cmd := strictGroup(&cobra.Command{
		Use:   "gateway",
		Short: "Set up a mail gateway for a domain",
	})
	cmd.AddCommand(
		newAddGatewayCloudflareCommand(),
		newAddGatewayResendCommand(),
		newAddGatewaySESCommand(),
	)
	return cmd
}
