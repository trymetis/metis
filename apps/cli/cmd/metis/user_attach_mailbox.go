package main

import (
	"github.com/spf13/cobra"
)

func newUserAttachMailboxCommand(flags *userAttachFlags) *cobra.Command {
	return &cobra.Command{
		Use:   "mailbox EMAIL ID",
		Short: "Attach the user's mailbox with this id to a workspace",
		Args:  cobra.ExactArgs(2),
		RunE: func(cmd *cobra.Command, args []string) error {
			return flags.run(cmd.Context(), args[0], "mailbox", "workspaceMailboxes.attach", "mailboxId", args[1])
		},
	}
}
