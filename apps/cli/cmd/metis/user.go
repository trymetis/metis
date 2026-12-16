package main

import (
	"github.com/spf13/cobra"
)

func newUserCommand() *cobra.Command {
	cmd := &cobra.Command{
		Use:   "user",
		Short: "Create users, set up their accounts and hand them over",
		Long: `Create users, connect their accounts and attach them to workspaces, then hand each account over to its person.

Every command reads its secrets from standard input, one per line, or asks for them on a terminal, and prints its result as JSON.`,
	}
	cmd.AddCommand(
		newUserCreateCommand(),
		newUserConnectCommand(),
		newUserAttachCommand(),
		newUserHandoverCommand(),
	)
	return needsRoot(modes(strictGroup(cmd), modeServer))
}
