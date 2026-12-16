package main

import (
	"github.com/spf13/cobra"
)

func newUserConnectImapCommand(flags *userConnectFlags) *cobra.Command {
	login := ""
	smtpLogin := ""
	cmd := &cobra.Command{
		Use:   "imap EMAIL",
		Short: "Connect a mailbox on an IMAP/SMTP server entry",
		Long: `Connect a mailbox on an IMAP/SMTP server entry for the user EMAIL.

Standard input: the user's account password, a current authenticator code, the mailbox login's password, and with --smtp-login the SMTP login's password.`,
		Args: cobra.ExactArgs(1),
		RunE: func(cmd *cobra.Command, args []string) error {
			return flags.run(cmd.Context(), args[0], "imap", func(reader *secretReader) (map[string]any, error) {
				fields, err := loginCredentials(&login, nil)(reader)
				if err != nil {
					return nil, err
				}
				fields["smtpAuth"] = nil
				if smtpLogin != "" {
					pass, err := reader.next("SMTP login password")
					if err != nil {
						return nil, err
					}
					fields["smtpAuth"] = map[string]any{"user": smtpLogin, "pass": pass}
				}
				return fields, nil
			})
		},
	}
	cmd.Flags().StringVar(&login, "login", "", "the mailbox login")
	cmd.Flags().StringVar(&smtpLogin, "smtp-login", "", "a separate SMTP login, when sending needs one")
	_ = cmd.MarkFlagRequired("login")
	return cmd
}
