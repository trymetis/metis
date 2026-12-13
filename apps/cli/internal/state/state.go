package state

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/netip"
	"os"
	"path/filepath"
	"time"

	"github.com/trymetis/metis/apps/cli/internal/version"
)

const (
	SchemaVersion = 3
	FileName      = "metis.json"
	LockName      = "metis.lock"
	DefaultPort   = 3000
	Loopback      = "127.0.0.1"
)

type Images struct {
	App       string `json:"app"`
	Preflight string `json:"preflight"`
	Worker    string `json:"worker"`
}

type App struct {
	Version string `json:"version"`
	Images  Images `json:"images"`
}

type Sqld struct{}

type Caddy struct{}

type Domain struct {
	Host   string `json:"host"`
	Proxy  bool   `json:"proxy,omitempty"`
	Listen string `json:"listen,omitempty"`
}

type UpdaterMode string

const (
	UpdaterSystemd UpdaterMode = "systemd"
	UpdaterDocker  UpdaterMode = "docker"
)

type UpdaterComponent struct {
	Mode UpdaterMode `json:"mode"`
}

type Worker struct {
	Replicas int `json:"replicas"`
}

type Redis struct{}

type Objstore struct {
	DataDir string `json:"dataDir"`
	Direct  bool   `json:"direct"`
}

type GatewayResend struct {
	Host           string `json:"host"`
	Database       string `json:"database"`
	Blobs          string `json:"blobs"`
	Version        string `json:"version"`
	ResendDomainID string `json:"resendDomainId,omitempty"`
	WebhookID      string `json:"webhookId,omitempty"`
}

type GatewayCloudflare struct {
	AccountID string   `json:"accountId"`
	ZoneID    string   `json:"zoneId"`
	D1ID      string   `json:"d1Id"`
	Endpoint  string   `json:"endpoint"`
	Addresses []string `json:"addresses,omitempty"`
	Version   string   `json:"version"`
}

type GatewaySES struct {
	Region   string `json:"region"`
	Account  string `json:"account"`
	Endpoint string `json:"endpoint"`
	RuleSet  string `json:"ruleSet"`
	Version  string `json:"version"`
}

type Gateway struct {
	Cloudflare *GatewayCloudflare `json:"cloudflare,omitempty"`
	Resend     *GatewayResend     `json:"resend,omitempty"`
	SES        *GatewaySES        `json:"ses,omitempty"`
}

const (
	BackendCloudflare = "cloudflare"
	BackendResend     = "resend"
	BackendSES        = "ses"
)

func (gateway Gateway) Backend() string {
	switch {
	case gateway.Cloudflare != nil:
		return BackendCloudflare
	case gateway.Resend != nil:
		return BackendResend
	case gateway.SES != nil:
		return BackendSES
	}
	return ""
}

func (components Components) ResendGateway() (string, *GatewayResend) {
	for domain, gateway := range components.Gateways {
		if gateway.Resend != nil {
			return domain, gateway.Resend
		}
	}
	return "", nil
}

type Components struct {
	Sqld     *Sqld              `json:"sqld,omitempty"`
	Caddy    *Caddy             `json:"caddy,omitempty"`
	Updater  *UpdaterComponent  `json:"updater,omitempty"`
	Worker   *Worker            `json:"worker,omitempty"`
	Redis    *Redis             `json:"redis,omitempty"`
	Objstore *Objstore          `json:"objstore,omitempty"`
	Gateways map[string]Gateway `json:"gateways,omitempty"`
}

type UpdaterRecord struct {
	Previous   *Images         `json:"previous"`
	SnapshotAt string          `json:"snapshotAt"`
	Last       json.RawMessage `json:"last"`
}

type Operation struct {
	Kind      string `json:"kind"`
	StartedAt string `json:"startedAt"`
}

type State struct {
	SchemaVersion    int           `json:"schemaVersion"`
	WrittenBy        string        `json:"writtenBy"`
	AppPort          int           `json:"appPort"`
	Domain           *Domain       `json:"domain,omitempty"`
	App              App           `json:"app"`
	Components       Components    `json:"components"`
	Updater          UpdaterRecord `json:"updater"`
	ExportRecipients []string      `json:"exportRecipients,omitempty"`
	Running          *Operation    `json:"running,omitempty"`
}

const (
	OperationExport = "export"
	OperationMove   = "move"
)

func (st *State) DomainHost() string {
	if st.Domain == nil {
		return ""
	}
	return st.Domain.Host
}

func (st *State) BehindProxy() bool {
	return st.Domain != nil && st.Domain.Proxy
}

func (st *State) ListenAddress() string {
	if st.BehindProxy() && st.Domain.Listen != "" {
		return st.Domain.Listen
	}
	return Loopback
}

func (st *State) LocalAddress() string {
	address, err := netip.ParseAddr(st.ListenAddress())
	switch {
	case err != nil:
		return Loopback
	case address.IsUnspecified() && address.Is6():
		return "::1"
	case address.IsUnspecified():
		return Loopback
	}
	return address.String()
}

func (st *State) RunningOperation() (string, time.Time, bool) {
	if st.Running == nil {
		return "", time.Time{}, false
	}
	started, err := time.Parse(time.RFC3339Nano, st.Running.StartedAt)
	if err != nil {
		return "", time.Time{}, false
	}
	switch st.Running.Kind {
	case OperationExport:
		return "An export", started, true
	case OperationMove:
		return "A database move", started, true
	}
	return "", time.Time{}, false
}

var ErrNotFound = errors.New("metis.json does not exist")

func New() *State {
	return &State{
		SchemaVersion: SchemaVersion,
		AppPort:       DefaultPort,
		Updater:       UpdaterRecord{Last: json.RawMessage("null")},
	}
}

func Path(dir string) string {
	return filepath.Join(dir, FileName)
}

func Load(dir string) (*State, error) {
	raw, err := os.ReadFile(Path(dir))
	if errors.Is(err, os.ErrNotExist) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, err
	}
	return decode(raw)
}

func decode(raw []byte) (*State, error) {
	var head struct {
		SchemaVersion int    `json:"schemaVersion"`
		WrittenBy     string `json:"writtenBy"`
	}
	if err := json.Unmarshal(raw, &head); err != nil {
		return nil, fmt.Errorf("metis.json: %w", err)
	}
	if head.SchemaVersion > SchemaVersion {
		return nil, fmt.Errorf("metis.json was written by Metis CLI %s; run sudo metis self-update", head.WrittenBy)
	}
	if head.SchemaVersion < 2 {
		upgraded, err := mergeGateways(raw)
		if err != nil {
			return nil, fmt.Errorf("metis.json: %w", err)
		}
		raw = upgraded
	}
	if head.SchemaVersion < 3 {
		upgraded, err := liftDomain(raw)
		if err != nil {
			return nil, fmt.Errorf("metis.json: %w", err)
		}
		raw = upgraded
	}
	st := New()
	if err := json.Unmarshal(raw, st); err != nil {
		return nil, fmt.Errorf("metis.json: %w", err)
	}
	if len(st.Updater.Last) == 0 {
		st.Updater.Last = json.RawMessage("null")
	}
	if st.AppPort == 0 {
		st.AppPort = DefaultPort
	}
	return st, nil
}

func mergeGateways(raw []byte) ([]byte, error) {
	var doc map[string]json.RawMessage
	if err := json.Unmarshal(raw, &doc); err != nil {
		return nil, err
	}
	var components map[string]json.RawMessage
	if len(doc["components"]) > 0 {
		if err := json.Unmarshal(doc["components"], &components); err != nil {
			return nil, err
		}
	}
	gateways := map[string]Gateway{}
	if old := components["gateway-cloudflare"]; len(old) > 0 {
		var byDomain map[string]GatewayCloudflare
		if err := json.Unmarshal(old, &byDomain); err != nil {
			return nil, err
		}
		for domain, gateway := range byDomain {
			gateways[domain] = Gateway{Cloudflare: &gateway}
		}
	}
	if old := components["gateway-resend"]; len(old) > 0 && string(old) != "null" {
		var gateway struct {
			Domain string `json:"domain"`
			GatewayResend
		}
		if err := json.Unmarshal(old, &gateway); err != nil {
			return nil, err
		}
		gateways[gateway.Domain] = Gateway{Resend: &gateway.GatewayResend}
	}
	if old := components["gateway-ses"]; len(old) > 0 {
		var byDomain map[string]GatewaySES
		if err := json.Unmarshal(old, &byDomain); err != nil {
			return nil, err
		}
		for domain, gateway := range byDomain {
			gateways[domain] = Gateway{SES: &gateway}
		}
	}
	delete(components, "gateway-cloudflare")
	delete(components, "gateway-resend")
	delete(components, "gateway-ses")
	if len(gateways) > 0 {
		merged, err := json.Marshal(gateways)
		if err != nil {
			return nil, err
		}
		components["gateways"] = merged
	}
	if components != nil {
		merged, err := json.Marshal(components)
		if err != nil {
			return nil, err
		}
		doc["components"] = merged
	}
	return json.Marshal(doc)
}

func liftDomain(raw []byte) ([]byte, error) {
	var doc map[string]json.RawMessage
	if err := json.Unmarshal(raw, &doc); err != nil {
		return nil, err
	}
	var components map[string]json.RawMessage
	if len(doc["components"]) > 0 {
		if err := json.Unmarshal(doc["components"], &components); err != nil {
			return nil, err
		}
	}
	old := components["caddy"]
	if len(old) == 0 || string(old) == "null" {
		return raw, nil
	}
	var caddy struct {
		Domain string `json:"domain"`
	}
	if err := json.Unmarshal(old, &caddy); err != nil {
		return nil, err
	}
	if caddy.Domain == "" {
		delete(components, "caddy")
	} else {
		components["caddy"] = json.RawMessage("{}")
		lifted, err := json.Marshal(Domain{Host: caddy.Domain})
		if err != nil {
			return nil, err
		}
		doc["domain"] = lifted
	}
	merged, err := json.Marshal(components)
	if err != nil {
		return nil, err
	}
	doc["components"] = merged
	return json.Marshal(doc)
}

func write(dir string, st *State) error {
	st.SchemaVersion = SchemaVersion
	st.WrittenBy = version.Version
	raw, err := json.MarshalIndent(st, "", "  ")
	if err != nil {
		return err
	}
	tmp := Path(dir) + ".tmp"
	if err := os.WriteFile(tmp, append(raw, '\n'), 0o600); err != nil {
		return err
	}
	if err := os.Chmod(tmp, 0o600); err != nil {
		return err
	}
	return os.Rename(tmp, Path(dir))
}

func Create(dir string, st *State) error {
	lock, err := Acquire(dir)
	if err != nil {
		return err
	}
	defer lock.Release()
	if _, err := os.Stat(Path(dir)); err == nil {
		return fmt.Errorf("%s already exists", Path(dir))
	}
	return write(dir, st)
}

func Update(dir string, change func(*State) error) (*State, error) {
	lock, err := Acquire(dir)
	if err != nil {
		return nil, err
	}
	defer lock.Release()
	return lock.Update(change)
}

func (lock *Lock) Update(change func(*State) error) (*State, error) {
	st, err := Load(lock.dir)
	if err != nil {
		return nil, err
	}
	if err := change(st); err != nil {
		return nil, err
	}
	if err := write(lock.dir, st); err != nil {
		return nil, err
	}
	return st, nil
}

func (st *State) RunningUpgradeStart() (time.Time, bool) {
	var last struct {
		State     string `json:"state"`
		StartedAt string `json:"startedAt"`
	}
	if len(st.Updater.Last) == 0 || json.Unmarshal(st.Updater.Last, &last) != nil {
		return time.Time{}, false
	}
	if last.State != "UPGRADE_STATE_RUNNING" {
		return time.Time{}, false
	}
	started, err := time.Parse(time.RFC3339Nano, last.StartedAt)
	return started, err == nil
}
