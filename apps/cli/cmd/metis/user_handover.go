package main

import (
	"github.com/spf13/cobra"
)

func newUserHandoverCommand() *cobra.Command {
	cmd := &cobra.Command{
		Use:   "handover EMAIL",
		Short: "Hand an account over to its person",
		Long: `Remove the account's password, authenticator app, passkeys and backup codes, end its sessions, and send its person a link to set their own password, valid for 7 days. When the server sends no email (the noop or log driver) or the email fails, the link is printed instead. At first sign-in the person sets up their own two-factor authentication; afterwards the CLI can no longer act for the account.

Standard input: the account password, then a current authenticator code.`,
		Args: cobra.ExactArgs(1),
		RunE: func(cmd *cobra.Command, args []string) error {
			ctx := cmd.Context()
			admin, err := requireAdmin(ctx)
			if err != nil {
				return err
			}
			secrets, err := newSecretReader(ctx).signIn()
			if err != nil {
				return err
			}
			handed, err := admin.HandOverUser(ctx, args[0], secrets.password, secrets.code)
			if err != nil {
				return err
			}
			return printJSON(handed)
		},
	}
	return cmd
}
