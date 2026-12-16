package main

import (
	"context"

	"github.com/spf13/cobra"
)

type userAttachFlags struct {
	workspace string
}

type attached struct {
	Email      string `json:"email"`
	Resource   string `json:"resource"`
	ResourceID string `json:"resourceId"`
	Workspace  string `json:"workspaceSlug"`
	LinkID     string `json:"linkId"`
	Slug       string `json:"slug"`
}

func newUserAttachCommand() *cobra.Command {
	flags := &userAttachFlags{}
	cmd := &cobra.Command{
		Use:   "attach",
		Short: "Attach a user's mailbox, calendar, drive or address book to one of their workspaces",
		Long: `Attach a user's mailbox, calendar, drive or address book to one of their workspaces, signed in as that user.

Standard input: the user's account password, then a current authenticator code.`,
	}
	cmd.PersistentFlags().StringVar(&flags.workspace, "workspace", "", "the workspace's slug")
	_ = cmd.MarkPersistentFlagRequired("workspace")
	cmd.AddCommand(
		newUserAttachMailboxCommand(flags),
		newUserAttachCalendarCommand(flags),
		newUserAttachDriveCommand(flags),
		newUserAttachAddressBookCommand(flags),
	)
	return strictGroup(cmd)
}

func (flags *userAttachFlags) run(ctx context.Context, email, resource, procedure, idField, id string) error {
	secrets, err := newSecretReader(ctx).signIn()
	if err != nil {
		return err
	}
	session, err := signInAs(ctx, email, secrets)
	if err != nil {
		return err
	}
	defer session.SignOut(ctx)
	var result struct {
		LinkID string `json:"linkId"`
		Slug   string `json:"slug"`
	}
	input := map[string]any{"workspaceSlug": flags.workspace, idField: id}
	if err := session.Call(ctx, procedure, input, &result); err != nil {
		return err
	}
	return printJSON(attached{
		Email:      email,
		Resource:   resource,
		ResourceID: id,
		Workspace:  flags.workspace,
		LinkID:     result.LinkID,
		Slug:       result.Slug,
	})
}
