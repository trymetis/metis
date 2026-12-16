package users

import (
	"context"
	"encoding/json"
	"errors"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"connectrpc.com/connect/v2"
	"connectrpc.com/connect/v2/connecthttp"
	"google.golang.org/protobuf/types/known/timestamppb"

	adminv1 "github.com/trymetis/metis/apps/cli/gen/metis/admin/v1"
	"github.com/trymetis/metis/apps/cli/gen/metis/admin/v1/adminv1connect"
	"github.com/trymetis/metis/apps/cli/internal/catalog"
)

type fakeAdmin struct {
	protocol uint32
	refuse   error
}

func (admin *fakeAdmin) GetInfo(context.Context, *adminv1.GetInfoRequest) (*adminv1.GetInfoResponse, error) {
	return &adminv1.GetInfoResponse{Protocol: admin.protocol}, nil
}

func (admin *fakeAdmin) CreateUser(_ context.Context, req *adminv1.CreateUserRequest) (*adminv1.CreateUserResponse, error) {
	if admin.refuse != nil {
		return nil, admin.refuse
	}
	return &adminv1.CreateUserResponse{UserId: "u1", Email: req.GetEmail(), WorkspaceSlug: "dee", TotpSecret: "SECRET", TotpUri: "otpauth://totp/x", BackupCodes: []string{"a-b"}}, nil
}

func (admin *fakeAdmin) HandOverUser(context.Context, *adminv1.HandOverUserRequest) (*adminv1.HandOverUserResponse, error) {
	return &adminv1.HandOverUserResponse{Emailed: false, Link: "https://mail.example.com/api/auth/reset-password/t", LinkExpiresAt: timestamppb.Now()}, nil
}

func serveAdmin(t *testing.T, admin *fakeAdmin) string {
	t.Helper()
	dir, err := os.MkdirTemp("", "metis-admin")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = os.RemoveAll(dir) })
	if err := os.MkdirAll(filepath.Join(dir, catalog.AdminDir), 0o700); err != nil {
		t.Fatal(err)
	}
	listener, err := net.Listen("unix", SocketPath(dir))
	if err != nil {
		t.Fatal(err)
	}
	server := connect.NewServer()
	adminv1connect.RegisterAdminServiceHandler(server, admin)
	mux := http.NewServeMux()
	connecthttp.Mount(mux, server)
	srv := &http.Server{Handler: mux}
	go func() { _ = srv.Serve(listener) }()
	t.Cleanup(func() { _ = srv.Close() })
	return dir
}

func TestConnectAdminWithoutASocketAsksForANewerApp(t *testing.T) {
	if _, err := ConnectAdmin(context.Background(), t.TempDir()); !errors.Is(err, ErrOldApp) {
		t.Fatalf("err %v", err)
	}
}

func TestConnectAdminRefusesAnOlderProtocol(t *testing.T) {
	dir := serveAdmin(t, &fakeAdmin{protocol: 0})
	_, err := ConnectAdmin(context.Background(), dir)
	if err == nil || !strings.Contains(err.Error(), "sudo metis update") {
		t.Fatalf("err %v", err)
	}
}

func TestCreateAndHandOverOverTheSocket(t *testing.T) {
	ctx := context.Background()
	dir := serveAdmin(t, &fakeAdmin{protocol: MinProtocol})
	admin, err := ConnectAdmin(ctx, dir)
	if err != nil {
		t.Fatal(err)
	}
	created, err := admin.CreateUser(ctx, "dee@example.com", "Dee", "password-0001")
	if err != nil {
		t.Fatal(err)
	}
	if created.Email != "dee@example.com" || created.TOTPSecret != "SECRET" || len(created.BackupCodes) != 1 {
		t.Fatalf("created %+v", created)
	}
	handed, err := admin.HandOverUser(ctx, "dee@example.com", "password-0001", "123456")
	if err != nil {
		t.Fatal(err)
	}
	if handed.Emailed || !strings.Contains(handed.Link, "/reset-password/") || handed.LinkExpiresAt.IsZero() {
		t.Fatalf("handed %+v", handed)
	}
}

func TestRefusalsKeepOnlyTheAppsMessage(t *testing.T) {
	ctx := context.Background()
	dir := serveAdmin(t, &fakeAdmin{protocol: MinProtocol, refuse: connect.NewError(connect.CodeAlreadyExists, "An account with that email already exists")})
	admin, err := ConnectAdmin(ctx, dir)
	if err != nil {
		t.Fatal(err)
	}
	_, err = admin.CreateUser(ctx, "dee@example.com", "Dee", "password-0001")
	if err == nil || err.Error() != "An account with that email already exists" {
		t.Fatalf("err %v", err)
	}
}

type fakeApp struct {
	t        *testing.T
	origin   string
	twoStep  bool
	signOuts int
	calls    []string
}

func (app *fakeApp) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	if r.Header.Get("Origin") != app.origin {
		http.Error(w, `{"message":"Invalid origin"}`, http.StatusForbidden)
		return
	}
	var body map[string]any
	_ = json.NewDecoder(r.Body).Decode(&body)
	switch r.URL.Path {
	case "/api/auth/sign-in/email":
		if body["password"] != "right" {
			w.WriteHeader(http.StatusUnauthorized)
			_, _ = w.Write([]byte(`{"message":"Invalid email or password"}`))
			return
		}
		http.SetCookie(w, &http.Cookie{Name: "__Secure-better-auth.two_factor", Value: "pending.sig", Secure: true})
		_ = json.NewEncoder(w).Encode(map[string]any{"twoFactorRedirect": app.twoStep})
	case "/api/auth/two-factor/verify":
		if !strings.Contains(r.Header.Get("Cookie"), "__Secure-better-auth.two_factor=pending.sig") || body["code"] != "123456" || body["method"] != "totp" {
			w.WriteHeader(http.StatusUnauthorized)
			_, _ = w.Write([]byte(`{"message":"Invalid code"}`))
			return
		}
		w.Header().Add("Set-Cookie", "__Secure-better-auth.two_factor=; Max-Age=0; Path=/")
		w.Header().Add("Set-Cookie", "__Secure-better-auth.session_token=tok%2Bsig; Path=/; HttpOnly; Secure")
		_, _ = w.Write([]byte(`{"token":"t"}`))
	case "/api/auth/limited":
		w.Header().Set("Retry-After", "42")
		w.WriteHeader(http.StatusTooManyRequests)
		_, _ = w.Write([]byte(`{"message":"Too many requests. Please try again later."}`))
	case "/api/auth/sign-out":
		app.signOuts++
		_, _ = w.Write([]byte(`{"success":true}`))
	default:
		app.calls = append(app.calls, r.URL.Path+" "+r.Header.Get("Cookie"))
		if !strings.Contains(r.Header.Get("Cookie"), "__Secure-better-auth.session_token=tok%2Bsig") || strings.Contains(r.Header.Get("Cookie"), "two_factor") {
			w.WriteHeader(http.StatusUnauthorized)
			_, _ = w.Write([]byte(`{"json":{"code":"UNAUTHORIZED","message":"Sign in first"}}`))
			return
		}
		if r.URL.Path == "/rpc/workspaceMailboxes/attach" {
			w.WriteHeader(http.StatusConflict)
			_, _ = w.Write([]byte(`{"json":{"code":"CONFLICT","message":"That mailbox is already in this workspace"}}`))
			return
		}
		input, _ := body["json"].(map[string]any)
		_ = json.NewEncoder(w).Encode(map[string]any{"json": map[string]any{"echo": input["email"]}})
	}
}

func TestSignInPassesTheAuthenticatorAndCallsRpc(t *testing.T) {
	app := &fakeApp{t: t, origin: "https://mail.example.com", twoStep: true}
	server := httptest.NewServer(app)
	defer server.Close()
	ctx := context.Background()

	if _, err := SignIn(ctx, server.URL, app.origin, "dee@example.com", "wrong", "123456"); err == nil || !strings.Contains(err.Error(), "Invalid email or password") {
		t.Fatalf("wrong password err %v", err)
	}
	if _, err := SignIn(ctx, server.URL, app.origin, "dee@example.com", "right", "000000"); err == nil || !strings.Contains(err.Error(), "Invalid code") {
		t.Fatalf("wrong code err %v", err)
	}

	session, err := SignIn(ctx, server.URL, app.origin, "dee@example.com", "right", "123456")
	if err != nil {
		t.Fatal(err)
	}
	var out struct {
		Echo string `json:"echo"`
	}
	if err := session.Call(ctx, "connections.createCredential", map[string]any{"email": "dee@example.com"}, &out); err != nil {
		t.Fatal(err)
	}
	if out.Echo != "dee@example.com" || app.calls[0] != "/rpc/connections/createCredential __Secure-better-auth.session_token=tok%2Bsig" {
		t.Fatalf("out %+v calls %v", out, app.calls)
	}
	err = session.Call(ctx, "workspaceMailboxes.attach", map[string]any{}, nil)
	if err == nil || err.Error() != "That mailbox is already in this workspace" {
		t.Fatalf("rpc err %v", err)
	}
	err = session.auth(ctx, "/limited", map[string]string{}, nil)
	if err == nil || err.Error() != "Too many requests. Please try again later (try again in 42 seconds)" {
		t.Fatalf("limited err %v", err)
	}
	session.SignOut(ctx)
	if app.signOuts != 1 {
		t.Fatalf("sign-outs %d", app.signOuts)
	}
}

func TestSignInRefusesAnAccountWithoutAnAuthenticator(t *testing.T) {
	app := &fakeApp{t: t, origin: "https://mail.example.com"}
	server := httptest.NewServer(app)
	defer server.Close()
	if _, err := SignIn(context.Background(), server.URL, app.origin, "dee@example.com", "right", "123456"); !errors.Is(err, ErrNoAuthenticator) {
		t.Fatalf("err %v", err)
	}
	if app.signOuts != 1 {
		t.Fatalf("the half-made session was not ended: %d", app.signOuts)
	}
}
