package users

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"sort"
	"strings"
	"time"
)

const sessionTimeout = 2 * time.Minute

const responseLimit = 4 << 20

var ErrNoAuthenticator = errors.New("that account signs in without an authenticator app, so the CLI cannot act for it")

type Session struct {
	base    string
	origin  string
	client  *http.Client
	cookies map[string]string
}

func SignIn(ctx context.Context, base, origin, email, password, code string) (*Session, error) {
	session := &Session{
		base:    strings.TrimRight(base, "/"),
		origin:  origin,
		client:  &http.Client{Timeout: sessionTimeout},
		cookies: map[string]string{},
	}
	var signedIn struct {
		TwoFactorRedirect bool `json:"twoFactorRedirect"`
	}
	if err := session.auth(ctx, "/sign-in/email", map[string]string{"email": email, "password": password}, &signedIn); err != nil {
		return nil, fmt.Errorf("signing in as %s: %w", email, err)
	}
	if !signedIn.TwoFactorRedirect {
		session.SignOut(ctx)
		return nil, ErrNoAuthenticator
	}
	if err := session.auth(ctx, "/two-factor/verify", map[string]string{"method": "totp", "code": code}, nil); err != nil {
		return nil, fmt.Errorf("confirming the authenticator code for %s: %w", email, err)
	}
	return session, nil
}

func (session *Session) SignOut(ctx context.Context) {
	_ = session.auth(context.WithoutCancel(ctx), "/sign-out", map[string]string{}, nil)
}

func (session *Session) Call(ctx context.Context, procedure string, input, out any) error {
	body, err := json.Marshal(map[string]any{"json": input})
	if err != nil {
		return err
	}
	path := "/rpc/" + strings.ReplaceAll(procedure, ".", "/")
	res, err := session.post(ctx, path, body)
	if err != nil {
		return err
	}
	var envelope struct {
		JSON json.RawMessage `json:"json"`
	}
	if err := json.Unmarshal(res.body, &envelope); err != nil {
		return fmt.Errorf("%s answered %d with a body that is not oRPC JSON", procedure, res.status)
	}
	if res.status >= 300 {
		return response{status: res.status, body: envelope.JSON, retryAfter: res.retryAfter}.failure()
	}
	if out == nil {
		return nil
	}
	return json.Unmarshal(envelope.JSON, out)
}

func (session *Session) auth(ctx context.Context, path string, input, out any) error {
	body, err := json.Marshal(input)
	if err != nil {
		return err
	}
	res, err := session.post(ctx, "/api/auth"+path, body)
	if err != nil {
		return err
	}
	if res.status >= 300 {
		return res.failure()
	}
	if out == nil {
		return nil
	}
	return json.Unmarshal(res.body, out)
}

type response struct {
	status     int
	body       []byte
	retryAfter string
}

func (res response) failure() error {
	var failure struct {
		Message string `json:"message"`
	}
	_ = json.Unmarshal(res.body, &failure)
	if failure.Message == "" {
		failure.Message = http.StatusText(res.status)
	}
	if res.status == http.StatusTooManyRequests && res.retryAfter != "" {
		return fmt.Errorf("%s (try again in %s seconds)", strings.TrimSuffix(failure.Message, "."), res.retryAfter)
	}
	return errors.New(failure.Message)
}

func (session *Session) post(ctx context.Context, path string, body []byte) (response, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, session.base+path, bytes.NewReader(body))
	if err != nil {
		return response{}, err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Origin", session.origin)
	req.Header.Set("User-Agent", "metis-cli")
	if cookie := session.cookieHeader(); cookie != "" {
		req.Header.Set("Cookie", cookie)
	}
	res, err := session.client.Do(req)
	if err != nil {
		return response{}, fmt.Errorf("reaching the app at %s: %w", session.base, err)
	}
	defer res.Body.Close()
	data, err := io.ReadAll(io.LimitReader(res.Body, responseLimit))
	if err != nil {
		return response{}, err
	}
	for _, line := range res.Header.Values("Set-Cookie") {
		session.keep(line)
	}
	retryAfter := res.Header.Get("Retry-After")
	if retryAfter == "" {
		retryAfter = res.Header.Get("X-Retry-After")
	}
	return response{status: res.StatusCode, body: data, retryAfter: retryAfter}, nil
}

func (session *Session) keep(line string) {
	parts := strings.Split(line, ";")
	name, value, ok := strings.Cut(strings.TrimSpace(parts[0]), "=")
	if !ok || name == "" {
		return
	}
	for _, attribute := range parts[1:] {
		if strings.EqualFold(strings.ReplaceAll(strings.TrimSpace(attribute), " ", ""), "max-age=0") {
			value = ""
		}
	}
	if value == "" {
		delete(session.cookies, name)
		return
	}
	session.cookies[name] = value
}

func (session *Session) cookieHeader() string {
	names := make([]string, 0, len(session.cookies))
	for name := range session.cookies {
		names = append(names, name)
	}
	sort.Strings(names)
	pairs := make([]string, 0, len(names))
	for _, name := range names {
		pairs = append(pairs, name+"="+session.cookies[name])
	}
	return strings.Join(pairs, "; ")
}
