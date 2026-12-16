package main

import (
	"context"
	"errors"

	"github.com/spf13/cobra"
)

type userConnectFlags struct {
	server    string
	serverID  string
	address   string
	workspace string
}

type connected struct {
	Email        string  `json:"email"`
	ConnectionID string  `json:"connectionId"`
	Resource     string  `json:"resource"`
	ResourceID   string  `json:"resourceId"`
	Workspace    *string `json:"workspaceSlug"`
	Slug         *string `json:"slug"`
}

func newUserConnectCommand() *cobra.Command {
	flags := &userConnectFlags{}
	cmd := &cobra.Command{
		Use:   "connect",
		Short: "Connect an account for a user on one of the server's entries",
		Long: `Connect an account for a user on one of the server's entries, signed in as that user.

Standard input: the user's account password, then a current authenticator code, then what the account itself needs, as each subcommand says.`,
	}
	cmd.PersistentFlags().StringVar(&flags.server, "server", "", "the server entry's name, as the connect page shows it")
	cmd.PersistentFlags().StringVar(&flags.serverID, "server-id", "", "the server entry's id, instead of its name")
	cmd.PersistentFlags().StringVar(&flags.address, "address", "", "the account's email address, which Metis shows for it")
	cmd.PersistentFlags().StringVar(&flags.workspace, "workspace", "", "a workspace slug of the user's to attach the new resource to")
	_ = cmd.MarkPersistentFlagRequired("address")
	cmd.AddCommand(
		newUserConnectImapCommand(flags),
		newUserConnectCaldavCommand(flags),
		newUserConnectCarddavCommand(flags),
		newUserConnectGatewayCommand(flags),
		newUserConnectS3Command(flags),
		newUserConnectWebdavCommand(flags),
		newUserConnectFtpCommand(flags),
		newUserConnectSftpCommand(flags),
	)
	return strictGroup(cmd)
}

func (flags *userConnectFlags) run(ctx context.Context, email, provider string, credentials func(*secretReader) (map[string]any, error)) error {
	if (flags.server == "") == (flags.serverID == "") {
		return errors.New("name the server entry with either --server or --server-id")
	}
	reader := newSecretReader(ctx)
	secrets, err := reader.signIn()
	if err != nil {
		return err
	}
	fields, err := credentials(reader)
	if err != nil {
		return err
	}
	fields["provider"] = provider
	fields["server"] = flags.server
	if flags.serverID != "" {
		fields["server"] = flags.serverID
		fields["serverId"] = flags.serverID
	}
	input := map[string]any{"email": flags.address, "credentials": fields}
	if flags.workspace != "" {
		input["attachToWorkspaceSlug"] = flags.workspace
	}

	session, err := signInAs(ctx, email, secrets)
	if err != nil {
		return err
	}
	defer session.SignOut(ctx)
	var result struct {
		ConnectionID string  `json:"connectionId"`
		Resource     string  `json:"resource"`
		ResourceID   string  `json:"resourceId"`
		Slug         *string `json:"slug"`
	}
	if err := session.Call(ctx, "connections.createCredential", input, &result); err != nil {
		return err
	}
	var workspace *string
	if flags.workspace != "" {
		workspace = &flags.workspace
	}
	return printJSON(connected{
		Email:        email,
		ConnectionID: result.ConnectionID,
		Resource:     result.Resource,
		ResourceID:   result.ResourceID,
		Workspace:    workspace,
		Slug:         result.Slug,
	})
}

func loginCredentials(login, root *string) func(*secretReader) (map[string]any, error) {
	return func(reader *secretReader) (map[string]any, error) {
		pass, err := reader.next("Login password")
		if err != nil {
			return nil, err
		}
		fields := map[string]any{"user": *login, "pass": pass}
		if root != nil && *root != "" {
			fields["root"] = *root
		}
		return fields, nil
	}
}
