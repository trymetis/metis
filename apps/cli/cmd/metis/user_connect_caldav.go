package main

import (
	"github.com/spf13/cobra"
)

func newUserConnectCaldavCommand(flags *userConnectFlags) *cobra.Command {
	login := ""
	cmd := &cobra.Command{
		Use:   "caldav EMAIL",
		Short: "Connect a calendar on a CalDAV server entry",
		Long: `Connect a calendar on a CalDAV server entry for the user EMAIL.

Standard input: the user's account password, a current authenticator code, then the login's password.`,
		Args: cobra.ExactArgs(1),
		RunE: func(cmd *cobra.Command, args []string) error {
			return flags.run(cmd.Context(), args[0], "caldav", loginCredentials(&login, nil))
		},
	}
	cmd.Flags().StringVar(&login, "login", "", "the server login")
	_ = cmd.MarkFlagRequired("login")
	return cmd
}
