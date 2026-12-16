package main

import (
	"github.com/spf13/cobra"
)

func newUserAttachCalendarCommand(flags *userAttachFlags) *cobra.Command {
	return &cobra.Command{
		Use:   "calendar EMAIL ID",
		Short: "Attach the user's calendar with this id to a workspace",
		Args:  cobra.ExactArgs(2),
		RunE: func(cmd *cobra.Command, args []string) error {
			return flags.run(cmd.Context(), args[0], "calendar", "workspaceCalendars.attach", "calendarId", args[1])
		},
	}
}
