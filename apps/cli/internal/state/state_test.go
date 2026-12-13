package state

import (
	"encoding/json"
	"os"
	"strings"
	"testing"
	"time"
)

func TestCreateUpdateLoad(t *testing.T) {
	dir := t.TempDir()
	st := New()
	st.App.Version = "1.4.0"
	if err := Create(dir, st); err != nil {
		t.Fatal(err)
	}
	if err := Create(dir, New()); err == nil {
		t.Fatal("Create overwrote an existing metis.json")
	}
	info, err := os.Stat(Path(dir))
	if err != nil || info.Mode().Perm() != 0o600 {
		t.Fatalf("metis.json mode %v %v", info, err)
	}
	updated, err := Update(dir, func(st *State) error {
		st.Components.Worker = &Worker{Replicas: 2}
		return nil
	})
	if err != nil || updated.Components.Worker.Replicas != 2 {
		t.Fatalf("update %+v %v", updated, err)
	}
	loaded, err := Load(dir)
	if err != nil || loaded.App.Version != "1.4.0" || loaded.Components.Worker == nil || string(loaded.Updater.Last) != "null" {
		t.Fatalf("load %+v %v", loaded, err)
	}
	if _, err := os.Stat(Path(dir) + ".tmp"); !os.IsNotExist(err) {
		t.Fatal("the temporary file was left behind")
	}
}

func TestNewerSchemaIsRefused(t *testing.T) {
	dir := t.TempDir()
	if err := os.WriteFile(Path(dir), []byte(`{"schemaVersion":4,"writtenBy":"0.4.0"}`), 0o600); err != nil {
		t.Fatal(err)
	}
	_, err := Load(dir)
	if err == nil || err.Error() != "metis.json was written by Metis CLI 0.4.0; run sudo metis self-update" {
		t.Fatalf("load: %v", err)
	}
}

func TestSchemaOneGatewaysBecomeOneMap(t *testing.T) {
	dir := t.TempDir()
	raw := `{"schemaVersion":1,"components":{"worker":{"replicas":1},` +
		`"gateway-resend":{"domain":"r.example.com","host":"resend.mail.example.com","database":"own","blobs":"dir","version":"1.0.0"},` +
		`"gateway-cloudflare":{"c.example.com":{"accountId":"a","zoneId":"z","d1Id":"d","endpoint":"https://c","version":"1.1.0"}},` +
		`"gateway-ses":{"s.example.com":{"region":"eu-west-1","account":"1","endpoint":"https://s","ruleSet":"metis","version":"1.2.0"}}}}`
	if err := os.WriteFile(Path(dir), []byte(raw), 0o600); err != nil {
		t.Fatal(err)
	}
	st, err := Load(dir)
	if err != nil {
		t.Fatal(err)
	}
	gateways := st.Components.Gateways
	if len(gateways) != 3 || gateways["r.example.com"].Resend.Host != "resend.mail.example.com" ||
		gateways["c.example.com"].Cloudflare.D1ID != "d" || gateways["s.example.com"].SES.Region != "eu-west-1" ||
		st.Components.Worker == nil {
		t.Fatalf("components %+v", st.Components)
	}
	if domain, resend := st.Components.ResendGateway(); domain != "r.example.com" || resend.Version != "1.0.0" {
		t.Fatalf("resend %s %+v", domain, resend)
	}
}

func TestSchemaTwoDomainMovesToTheTop(t *testing.T) {
	dir := t.TempDir()
	if err := os.WriteFile(Path(dir), []byte(`{"schemaVersion":2,"components":{"caddy":{"domain":"mail.example.com"},"worker":{"replicas":1}}}`), 0o600); err != nil {
		t.Fatal(err)
	}
	st, err := Load(dir)
	if err != nil {
		t.Fatal(err)
	}
	if st.Components.Caddy == nil || st.Domain == nil || *st.Domain != (Domain{Host: "mail.example.com"}) || st.Components.Worker == nil {
		t.Fatalf("state %+v %+v", st.Domain, st.Components)
	}
	if st.BehindProxy() || st.ListenAddress() != Loopback {
		t.Fatalf("caddy install behind a proxy: %s", st.ListenAddress())
	}
	if err := os.WriteFile(Path(dir), []byte(`{"schemaVersion":2,"components":{"caddy":{"domain":""}}}`), 0o600); err != nil {
		t.Fatal(err)
	}
	if st, err = Load(dir); err != nil || st.Components.Caddy != nil || st.Domain != nil {
		t.Fatalf("empty caddy %+v %v", st, err)
	}
	if err := os.WriteFile(Path(dir), []byte(`{"schemaVersion":2,"components":{}}`), 0o600); err != nil {
		t.Fatal(err)
	}
	if st, err = Load(dir); err != nil || st.Components.Caddy != nil || st.Domain != nil {
		t.Fatalf("no caddy %+v %v", st, err)
	}
}

func TestListenAddress(t *testing.T) {
	st := New()
	st.Domain = &Domain{Host: "mail.example.com", Listen: "192.168.1.10"}
	if st.ListenAddress() != Loopback {
		t.Fatal("a listen address applies without the proxy")
	}
	for listen, local := range map[string]string{"": Loopback, "192.168.1.10": "192.168.1.10", "0.0.0.0": Loopback, "::": "::1"} {
		st.Domain = &Domain{Host: "mail.example.com", Proxy: true, Listen: listen}
		if got := st.LocalAddress(); got != local {
			t.Fatalf("local address for %q is %s, want %s", listen, got, local)
		}
	}
}

func TestRunningUpgradeHoldsTheLock(t *testing.T) {
	dir := t.TempDir()
	st := New()
	started := time.Date(2026, 11, 11, 14, 2, 0, 0, time.Local)
	st.Updater.Last, _ = json.Marshal(map[string]string{"state": "UPGRADE_STATE_RUNNING", "startedAt": started.UTC().Format(time.RFC3339Nano)})
	if err := Create(dir, st); err != nil {
		t.Fatal(err)
	}
	held, err := Acquire(dir)
	if err != nil {
		t.Fatal(err)
	}
	defer held.Release()
	_, err = Update(dir, func(*State) error { return nil })
	if err == nil || !strings.HasPrefix(err.Error(), "An upgrade is running (started 14:02).") {
		t.Fatalf("update during an upgrade: %v", err)
	}
	if _, err := held.Update(func(st *State) error { st.AppPort = 3001; return nil }); err != nil {
		t.Fatal(err)
	}
}

func TestRunningExportAndMoveHoldTheLock(t *testing.T) {
	for kind, want := range map[string]string{OperationExport: "An export is running (started 14:02)", OperationMove: "A database move is running (started 14:02)"} {
		dir := t.TempDir()
		st := New()
		started := time.Date(2026, 11, 11, 14, 2, 0, 0, time.Local)
		st.Running = &Operation{Kind: kind, StartedAt: started.UTC().Format(time.RFC3339Nano)}
		st.ExportRecipients = []string{"-----BEGIN PUBLIC KEY-----"}
		if err := Create(dir, st); err != nil {
			t.Fatal(err)
		}
		held, err := Acquire(dir)
		if err != nil {
			t.Fatal(err)
		}
		_, err = Update(dir, func(*State) error { return nil })
		if err == nil || !strings.HasPrefix(err.Error(), want) {
			t.Fatalf("update during %s: %v", kind, err)
		}
		held.Release()
		loaded, err := Load(dir)
		if err != nil || len(loaded.ExportRecipients) != 1 || loaded.Running == nil || loaded.Running.Kind != kind {
			t.Fatalf("loaded %+v %v", loaded, err)
		}
	}
}
