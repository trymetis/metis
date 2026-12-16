package main

import (
	"github.com/spf13/cobra"
)

func newUserAttachDriveCommand(flags *userAttachFlags) *cobra.Command {
	return &cobra.Command{
		Use:   "drive EMAIL ID",
		Short: "Attach the user's drive with this id to a workspace",
		Args:  cobra.ExactArgs(2),
		RunE: func(cmd *cobra.Command, args []string) error {
			return flags.run(cmd.Context(), args[0], "drive", "workspaceDrives.attach", "driveId", args[1])
		},
	}
}
