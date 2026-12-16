package main

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/url"
	"os"
	"path/filepath"
	"strconv"
	"strings"

	"golang.org/x/term"

	"github.com/trymetis/metis/apps/cli/internal/envfile"
	"github.com/trymetis/metis/apps/cli/internal/state"
	"github.com/trymetis/metis/apps/cli/internal/ui"
	"github.com/trymetis/metis/apps/cli/internal/users"
)

type secretReader struct {
	ctx    context.Context
	reader *bufio.Reader
	prompt bool
}

func newSecretReader(ctx context.Context) *secretReader {
	return &secretReader{
		ctx:    ctx,
		reader: bufio.NewReader(os.Stdin),
		prompt: term.IsTerminal(int(os.Stdin.Fd())) && term.IsTerminal(int(os.Stderr.Fd())),
	}
}

func (secrets *secretReader) next(label string) (string, error) {
	if secrets.prompt {
		previous := ui.Out
		ui.Out = os.Stderr
		defer func() { ui.Out = previous }()
		return ui.Secret(secrets.ctx, label, "")
	}
	line, err := secrets.reader.ReadString('\n')
	if err != nil && !(errors.Is(err, io.EOF) && line != "") {
		return "", fmt.Errorf("reading %s from standard input: it has no line for it", strings.ToLower(label))
	}
	value := strings.TrimRight(line, "\r\n")
	if value == "" {
		return "", fmt.Errorf("reading %s from standard input: its line is empty", strings.ToLower(label))
	}
	return value, nil
}

type signInSecrets struct {
	password string
	code     string
}

func (secrets *secretReader) signIn() (signInSecrets, error) {
	password, err := secrets.next("Account password")
	if err != nil {
		return signInSecrets{}, err
	}
	code, err := secrets.next("Authenticator code")
	if err != nil {
		return signInSecrets{}, err
	}
	return signInSecrets{password: password, code: strings.TrimSpace(code)}, nil
}

func requireAdmin(ctx context.Context) (*users.Admin, error) {
	return users.ConnectAdmin(ctx, detected.InstallDir)
}

func appTarget() (base, origin string, err error) {
	st, err := state.Load(detected.InstallDir)
	if err != nil {
		return "", "", err
	}
	env, err := envfile.Read(filepath.Join(detected.InstallDir, ".env"))
	if err != nil {
		return "", "", err
	}
	authURL, err := url.Parse(env.Value("BETTER_AUTH_URL"))
	if err != nil || authURL.Scheme == "" || authURL.Host == "" {
		return "", "", errors.New("BETTER_AUTH_URL in .env is not a URL")
	}
	base = "http://" + net.JoinHostPort(st.LocalAddress(), strconv.Itoa(st.AppPort))
	return base, authURL.Scheme + "://" + authURL.Host, nil
}

func signInAs(ctx context.Context, email string, secrets signInSecrets) (*users.Session, error) {
	if _, err := requireAdmin(ctx); err != nil {
		return nil, err
	}
	base, origin, err := appTarget()
	if err != nil {
		return nil, err
	}
	return users.SignIn(ctx, base, origin, email, secrets.password, secrets.code)
}

func printJSON(value any) error {
	data, err := json.MarshalIndent(value, "", "  ")
	if err != nil {
		return err
	}
	_, err = fmt.Fprintln(os.Stdout, string(data))
	return err
}
