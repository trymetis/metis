package export

import (
	"context"
	"fmt"
	"net/url"
	"os"
	"path/filepath"

	"github.com/trymetis/metis/apps/cli/internal/archive"
	"github.com/trymetis/metis/apps/cli/internal/dbcopy"
	"github.com/trymetis/metis/apps/cli/internal/hrana"
)

type LoadOptions struct {
	Archive    string
	Identity   archive.Identity
	AppURL     string
	AppToken   string
	NewAuthURL string
	Logf       func(format string, args ...any)
}

type LoadResult struct {
	Env         *Env
	AppVersion  string
	URLChanged  bool
	PreviousURL string
}

func Driver(raw string) (string, error) {
	parsed, err := url.Parse(raw)
	if err != nil {
		return "", fmt.Errorf("%q is not a URL", raw)
	}
	switch parsed.Scheme {
	case "libsql":
		return "turso", nil
	case "http", "https", "ws", "wss":
		return "sqld", nil
	}
	return "", fmt.Errorf("%q needs a libsql:// address (Turso) or an http(s):// or ws(s):// address (sqld)", raw)
}

func CheckTarget(urlFlag, url, tokenFlag, token string) (string, error) {
	driver, err := Driver(url)
	if err != nil {
		return "", fmt.Errorf("%s: %w", urlFlag, err)
	}
	if token == "" {
		return "", fmt.Errorf("pass %s: the app needs a token for its database", tokenFlag)
	}
	return driver, nil
}

func Load(ctx context.Context, opts LoadOptions) (LoadResult, error) {
	if opts.Logf == nil {
		opts.Logf = func(string, ...any) {}
	}
	driver, err := CheckTarget("--database-url", opts.AppURL, "--database-token", opts.AppToken)
	if err != nil {
		return LoadResult{}, err
	}
	meta, err := archive.ReadMetadata(opts.Archive)
	if err != nil {
		return LoadResult{}, err
	}
	app, err := hrana.New(opts.AppURL, opts.AppToken)
	if err != nil {
		return LoadResult{}, fmt.Errorf("--database-url: %w", err)
	}
	if err := dbcopy.Empty(ctx, app); err != nil {
		return LoadResult{}, fmt.Errorf("--database-url: %w", err)
	}

	dir := filepath.Dir(opts.Archive)
	if err := archive.CleanStale(dir); err != nil {
		return LoadResult{}, err
	}
	tmp, err := archive.TempDir(dir)
	if err != nil {
		return LoadResult{}, err
	}
	defer os.RemoveAll(tmp)
	opts.Logf("decrypting the archive")
	written, err := archive.Extract(opts.Archive, opts.Identity, tmp, archive.App, archive.BootEnv)
	if err != nil {
		return LoadResult{}, err
	}
	opts.Logf("loading the app database")
	if _, err := dbcopy.Load(ctx, written[archive.App], app); err != nil {
		return LoadResult{}, fmt.Errorf("loading the app database: %w", err)
	}

	raw, err := os.ReadFile(written[archive.BootEnv])
	if err != nil {
		return LoadResult{}, err
	}
	env, err := ParseEnv(string(raw))
	if err != nil {
		return LoadResult{}, fmt.Errorf("reading boot.env: %w", err)
	}
	env.Set("METIS_DB_DRIVER", driver)
	env.Set("DATABASE_URL", opts.AppURL)
	env.Set("DATABASE_AUTH_TOKEN", opts.AppToken)
	result := LoadResult{Env: env, AppVersion: meta.Header.AppVersion, PreviousURL: env.Get("BETTER_AUTH_URL")}
	if opts.NewAuthURL != "" && opts.NewAuthURL != result.PreviousURL {
		env.Set("BETTER_AUTH_URL", opts.NewAuthURL)
		result.URLChanged = true
	}
	return result, nil
}
