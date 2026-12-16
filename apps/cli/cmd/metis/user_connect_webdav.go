package main

import (
	"github.com/spf13/cobra"
)

func newUserConnectWebdavCommand(flags *userConnectFlags) *cobra.Command {
	login := ""
	root := ""
	cmd := &cobra.Command{
		Use:   "webdav EMAIL",
		Short: "Connect a drive on a WebDAV server entry",
		Long: `Connect a drive on a WebDAV server entry for the user EMAIL.

Standard input: the user's account password, a current authenticator code, then the login's password.`,
		Args: cobra.ExactArgs(1),
		RunE: func(cmd *cobra.Command, args []string) error {
			return flags.run(cmd.Context(), args[0], "webdav", loginCredentials(&login, &root))
		},
	}
	cmd.Flags().StringVar(&login, "login", "", "the server login")
	cmd.Flags().StringVar(&root, "root", "", "a folder on the server to use as the drive's top")
	_ = cmd.MarkFlagRequired("login")
	return cmd
}
