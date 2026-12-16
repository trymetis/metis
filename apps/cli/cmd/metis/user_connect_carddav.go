package main

import (
	"github.com/spf13/cobra"
)

func newUserConnectCarddavCommand(flags *userConnectFlags) *cobra.Command {
	login := ""
	cmd := &cobra.Command{
		Use:   "carddav EMAIL",
		Short: "Connect an address book on a CardDAV server entry",
		Long: `Connect an address book on a CardDAV server entry for the user EMAIL.

Standard input: the user's account password, a current authenticator code, then the login's password.`,
		Args: cobra.ExactArgs(1),
		RunE: func(cmd *cobra.Command, args []string) error {
			return flags.run(cmd.Context(), args[0], "carddav", loginCredentials(&login, nil))
		},
	}
	cmd.Flags().StringVar(&login, "login", "", "the server login")
	_ = cmd.MarkFlagRequired("login")
	return cmd
}
