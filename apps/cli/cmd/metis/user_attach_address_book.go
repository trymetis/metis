package main

import (
	"github.com/spf13/cobra"
)

func newUserAttachAddressBookCommand(flags *userAttachFlags) *cobra.Command {
	return &cobra.Command{
		Use:   "address-book EMAIL ID",
		Short: "Attach the user's address book with this id to a workspace",
		Args:  cobra.ExactArgs(2),
		RunE: func(cmd *cobra.Command, args []string) error {
			return flags.run(cmd.Context(), args[0], "addressbook", "workspaceAddressBooks.attach", "addressBookId", args[1])
		},
	}
}
