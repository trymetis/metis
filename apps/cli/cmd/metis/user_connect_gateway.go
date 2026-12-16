package main

import (
	"github.com/spf13/cobra"
)

func newUserConnectGatewayCommand(flags *userConnectFlags) *cobra.Command {
	cmd := &cobra.Command{
		Use:   "gateway EMAIL",
		Short: "Connect a mailbox on a mail gateway entry",
		Long: `Connect a mailbox on a mail gateway entry for the user EMAIL, with a mailbox token from metis gateway token create.

Standard input: the user's account password, a current authenticator code, then the mailbox token.`,
		Args: cobra.ExactArgs(1),
		RunE: func(cmd *cobra.Command, args []string) error {
			return flags.run(cmd.Context(), args[0], "gateway", func(reader *secretReader) (map[string]any, error) {
				token, err := reader.next("Mailbox token")
				if err != nil {
					return nil, err
				}
				return map[string]any{"token": token}, nil
			})
		},
	}
	return cmd
}
