package main

import (
	"strings"

	"github.com/spf13/cobra"
)

func newUserCreateCommand() *cobra.Command {
	name := ""
	cmd := &cobra.Command{
		Use:   "create EMAIL",
		Short: "Create a user with a password and an authenticator app",
		Long: `Create a user with a password and an authenticator app, and print the authenticator secret and backup codes once.

Standard input: the password.`,
		Args: cobra.ExactArgs(1),
		RunE: func(cmd *cobra.Command, args []string) error {
			ctx := cmd.Context()
			admin, err := requireAdmin(ctx)
			if err != nil {
				return err
			}
			password, err := newSecretReader(ctx).next("Password")
			if err != nil {
				return err
			}
			created, err := admin.CreateUser(ctx, args[0], strings.TrimSpace(name), password)
			if err != nil {
				return err
			}
			return printJSON(created)
		},
	}
	cmd.Flags().StringVar(&name, "name", "", "the person's name")
	_ = cmd.MarkFlagRequired("name")
	return cmd
}
