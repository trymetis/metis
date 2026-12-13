package main

import "github.com/spf13/cobra"

func newRemoveGatewayCommand() *cobra.Command {
	cmd := strictGroup(&cobra.Command{
		Use:   "gateway",
		Short: "Remove a mail gateway",
	})
	cmd.AddCommand(
		newRemoveGatewayCloudflareCommand(),
		newRemoveGatewayResendCommand(),
		newRemoveGatewaySESCommand(),
	)
	return cmd
}
