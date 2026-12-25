package main

import (
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"

	"github.com/spf13/cobra"

	"github.com/trymetis/metis/apps/cli/internal/archive"
	"github.com/trymetis/metis/apps/cli/internal/components"
	"github.com/trymetis/metis/apps/cli/internal/dbcopy"
	"github.com/trymetis/metis/apps/cli/internal/export"
	"github.com/trymetis/metis/apps/cli/internal/hrana"
	"github.com/trymetis/metis/apps/cli/internal/stack"
	"github.com/trymetis/metis/apps/cli/internal/state"
	"github.com/trymetis/metis/apps/cli/internal/ui"
)

type dbMoveFlags struct {
	appURL   string
	appToken string
	yes      bool
}

func newDBMoveCommand() *cobra.Command {
	flags := dbMoveFlags{}
	cmd := &cobra.Command{
		Use:   "move",
		Short: "Move this server's database to an empty libSQL database and run on it",
		Args:  cobra.NoArgs,
		RunE: func(cmd *cobra.Command, _ []string) error {
			return runDBMove(cmd.Context(), flags)
		},
	}
	cmd.Flags().StringVar(&flags.appURL, "to", "", "the empty database (libsql:// for Turso, http(s):// for sqld)")
	cmd.Flags().StringVar(&flags.appToken, "token", "", "its token (required)")
	cmd.Flags().BoolVar(&flags.yes, "yes", false, "go ahead without asking")
	return needsRoot(modes(cmd, modeServer))
}

func runDBMove(ctx context.Context, flags dbMoveFlags) (err error) {
	driver, err := export.CheckTarget("--to", flags.appURL, "--token", flags.appToken)
	if err != nil {
		return err
	}
	dir := detected.InstallDir
	ok, err := ui.Confirm(ctx, "Move the database?", fmt.Sprintf("The app goes into maintenance, its database is copied to %s, and the app comes back on it. The current database is left as it is.", flags.appURL), flags.yes)
	if err != nil {
		return err
	}
	if !ok {
		return errors.New("nothing changed")
	}
	stk, _, err := serverStack()
	if err != nil {
		return err
	}
	st, err := state.Load(dir)
	if err != nil {
		return err
	}
	target, err := hrana.New(flags.appURL, flags.appToken)
	if err != nil {
		return err
	}
	if err := dbcopy.Empty(ctx, target); err != nil {
		return fmt.Errorf("--to: %w", err)
	}
	env, err := export.ReadEnv(components.EnvPath(dir))
	if err != nil {
		return err
	}
	source, err := stackClient(ctx, stk, env.Get("DATABASE_URL"), env.Get("DATABASE_AUTH_TOKEN"))
	if err != nil {
		return err
	}

	if err := copyToTarget(ctx, stk, st, dir, source, target); err != nil {
		return err
	}
	ui.Done("Copied the database")
	err = change(ctx, true, nil, func(in *components.Install) error {
		in.Env.Set("METIS_DB_DRIVER", driver)
		in.Env.Set("DATABASE_URL", flags.appURL)
		in.Env.Set("DATABASE_AUTH_TOKEN", flags.appToken)
		return nil
	})
	if err != nil {
		return fmt.Errorf("%w\n.env already names the new database; fix the cause, then run sudo metis apply", err)
	}
	ui.Done("Metis runs on the new database")
	if st.Components.Sqld != nil {
		if _, resend := st.Components.ResendGateway(); resend != nil && resend.Database == "stack" {
			ui.Info("sqld keeps the old copy and still serves the Resend gateway.")
		} else {
			ui.Info("sqld keeps the old copy. Once you are sure, remove it with sudo metis remove sqld --purge.")
		}
	}
	return nil
}

func copyToTarget(ctx context.Context, stk *stack.Stack, st *state.State, dir string, source, target *hrana.Client) (err error) {
	lock, err := state.Acquire(dir)
	if err != nil {
		return err
	}
	defer lock.Release()
	if err := markRunning(lock, state.OperationMove); err != nil {
		return err
	}
	defer clearRunning(lock)
	if err := archive.CleanStale(dir); err != nil {
		return err
	}
	if err := stk.Maintenance(ctx, st, true); err != nil {
		return fmt.Errorf("putting the app in maintenance: %w", err)
	}
	defer func() {
		if err != nil {
			if offErr := stk.Maintenance(context.WithoutCancel(ctx), st, false); offErr != nil {
				ui.Warn("Taking the app out of maintenance failed: %v. Run sudo metis apply.", offErr)
			}
		}
	}()
	tmp, err := archive.TempDir(dir)
	if err != nil {
		return err
	}
	defer os.RemoveAll(tmp)
	file := filepath.Join(tmp, "app.sqlite")
	ui.Faint("  copying the database")
	if _, err := dbcopy.Dump(ctx, source, file); err != nil {
		return fmt.Errorf("copying the database: %w", err)
	}
	if _, err := dbcopy.Load(ctx, file, target); err != nil {
		return fmt.Errorf("loading the database: %w", err)
	}
	return nil
}
