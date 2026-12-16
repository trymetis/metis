package users

import (
	"context"
	"errors"
	"fmt"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"time"

	"connectrpc.com/connect/v2"
	"connectrpc.com/connect/v2/connecthttp"

	adminv1 "github.com/trymetis/metis/apps/cli/gen/metis/admin/v1"
	"github.com/trymetis/metis/apps/cli/gen/metis/admin/v1/adminv1connect"
	"github.com/trymetis/metis/apps/cli/internal/catalog"
)

const MinProtocol = 1

const adminTimeout = 60 * time.Second

var ErrOldApp = errors.New("the running Metis app has no admin socket; run sudo metis apply, and sudo metis update if the app release is older than this CLI")

type Admin struct {
	client adminv1connect.AdminServiceClient
}

func SocketPath(installDir string) string {
	return filepath.Join(installDir, catalog.AdminDir, catalog.AdminSocket)
}

func ConnectAdmin(ctx context.Context, installDir string) (*Admin, error) {
	path := SocketPath(installDir)
	if _, err := os.Stat(path); err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return nil, ErrOldApp
		}
		return nil, err
	}
	httpClient := &http.Client{
		Timeout: adminTimeout,
		Transport: &http.Transport{
			DialContext: func(ctx context.Context, _, _ string) (net.Conn, error) {
				var dialer net.Dialer
				return dialer.DialContext(ctx, "unix", path)
			},
		},
	}
	transport := connecthttp.NewTransport(httpClient, "http://admin")
	admin := &Admin{client: adminv1connect.NewAdminServiceClient(connect.NewClient(transport))}
	info, err := admin.client.GetInfo(ctx, &adminv1.GetInfoRequest{})
	if err != nil {
		var connectErr *connect.Error
		if errors.As(err, &connectErr) && connectErr.Code() == connect.CodeUnimplemented {
			return nil, ErrOldApp
		}
		return nil, fmt.Errorf("the app's admin socket did not answer (is the app running? see metis status): %w", err)
	}
	if info.GetProtocol() < MinProtocol {
		return nil, fmt.Errorf("the running Metis app speaks admin protocol %d and this CLI needs %d; run sudo metis update", info.GetProtocol(), MinProtocol)
	}
	return admin, nil
}

type Created struct {
	UserID        string   `json:"userId"`
	Email         string   `json:"email"`
	WorkspaceSlug string   `json:"workspaceSlug"`
	TOTPSecret    string   `json:"totpSecret"`
	TOTPURI       string   `json:"totpUri"`
	BackupCodes   []string `json:"backupCodes"`
}

func (admin *Admin) CreateUser(ctx context.Context, email, name, password string) (*Created, error) {
	res, err := admin.client.CreateUser(ctx, &adminv1.CreateUserRequest{Email: email, Name: name, Password: password})
	if err != nil {
		return nil, plain(err)
	}
	return &Created{
		UserID:        res.GetUserId(),
		Email:         res.GetEmail(),
		WorkspaceSlug: res.GetWorkspaceSlug(),
		TOTPSecret:    res.GetTotpSecret(),
		TOTPURI:       res.GetTotpUri(),
		BackupCodes:   res.GetBackupCodes(),
	}, nil
}

type HandedOver struct {
	Email         string    `json:"email"`
	Emailed       bool      `json:"emailed"`
	Link          string    `json:"link,omitempty"`
	LinkExpiresAt time.Time `json:"linkExpiresAt"`
}

func (admin *Admin) HandOverUser(ctx context.Context, email, password, code string) (*HandedOver, error) {
	res, err := admin.client.HandOverUser(ctx, &adminv1.HandOverUserRequest{Email: email, Password: password, Code: code})
	if err != nil {
		return nil, plain(err)
	}
	return &HandedOver{
		Email:         email,
		Emailed:       res.GetEmailed(),
		Link:          res.GetLink(),
		LinkExpiresAt: res.GetLinkExpiresAt().AsTime(),
	}, nil
}

func plain(err error) error {
	var connectErr *connect.Error
	if errors.As(err, &connectErr) {
		return errors.New(connectErr.Message())
	}
	return err
}
