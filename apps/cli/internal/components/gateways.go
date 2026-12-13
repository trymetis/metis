package components

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/credentials"
	"github.com/aws/aws-sdk-go-v2/service/s3"
	"golang.org/x/mod/semver"

	"github.com/trymetis/metis/apps/cli/internal/catalog"
	"github.com/trymetis/metis/apps/cli/internal/cloudflare"
	"github.com/trymetis/metis/apps/cli/internal/gateways"
	"github.com/trymetis/metis/apps/cli/internal/resend"
	"github.com/trymetis/metis/apps/cli/internal/secrets"
	"github.com/trymetis/metis/apps/cli/internal/ses"
	"github.com/trymetis/metis/apps/cli/internal/sqld"
	"github.com/trymetis/metis/apps/cli/internal/state"
	"github.com/trymetis/metis/apps/cli/internal/ui"
)

const (
	GatewayServersKey = "METIS_GATEWAY_SERVERS"
	resendEnvFile     = "gateway-resend.env"
	sqldResendEnvFile = "sqld-resend.env"
	verifyEvery       = 15 * time.Second
	verifyFor         = 10 * time.Minute
)

const GatewayComponent = "gateway"

var gatewayLabels = map[string]string{
	state.BackendCloudflare: "Cloudflare Email",
	state.BackendResend:     "Resend",
	state.BackendSES:        "Amazon SES",
}

func init() {
	Register(gatewayComponent{})
}

func GatewayLabel(backend string) string {
	return gatewayLabels[backend]
}

func progress(line string) {
	ui.Done("%s", line)
}

func ServerID(domain string) string {
	return "metis-gateway-" + gateways.Slug(domain)
}

func GatewayEntry(backend, domain, endpoint string) map[string]any {
	return map[string]any{"id": ServerID(domain), "name": domain, "domain": domain, "endpoint": endpoint, "logo": backend}
}

type gatewayComponent struct{}

func (gatewayComponent) Name() string                { return GatewayComponent }
func (gatewayComponent) Requires() []string          { return nil }
func (gatewayComponent) Validate(*state.State) error { return nil }

func (gatewayComponent) Describe(opts Options) string {
	if domain := gateways.NormalizeDomain(opts.Domain); domain != "" {
		return fmt.Sprintf("the %s gateway for %s", GatewayLabel(opts.Backend), domain)
	}
	return fmt.Sprintf("the %s gateway", GatewayLabel(opts.Backend))
}

func (gatewayComponent) Warning(_ *Install, adding bool) string {
	if adding {
		return ""
	}
	return "Mailboxes connected through this gateway are quarantined when the app restarts."
}

func (gatewayComponent) Status(ctx context.Context, st *state.State) (string, bool) {
	if len(st.Components.Gateways) == 0 {
		return "", false
	}
	var parts []string
	for domain, gateway := range st.Components.Gateways {
		switch {
		case gateway.Cloudflare != nil:
			parts = append(parts, fmt.Sprintf("%s on Cloudflare Email %s", domain, versionNote(ctx, gateways.Cloudflare, gateway.Cloudflare.Version)))
		case gateway.Resend != nil:
			parts = append(parts, fmt.Sprintf("%s on Resend at https://%s, %s", domain, gateway.Resend.Host, versionNote(ctx, gateways.Resend, gateway.Resend.Version)))
		case gateway.SES != nil:
			part := fmt.Sprintf("%s on Amazon SES in %s %s", domain, gateway.SES.Region, versionNote(ctx, gateways.SES, gateway.SES.Version))
			if client, err := ses.New(ctx, gateway.SES.Region); err == nil {
				if failed, err := client.FailedReceipts(ctx, domain); err == nil && failed > 0 {
					part += fmt.Sprintf(", %d failed receipt(s) in %s-failed", failed, ses.ResourceName(domain))
				}
			}
			parts = append(parts, part)
		}
	}
	slices.Sort(parts)
	return strings.Join(parts, "; "), true
}

func (gatewayComponent) Add(ctx context.Context, in *Install, opts Options) error {
	domain := gateways.NormalizeDomain(opts.Domain)
	if domain == "" {
		return errors.New("pass --domain example.com")
	}
	if current, ok := in.State.Components.Gateways[domain]; ok && current.Backend() != opts.Backend {
		return fmt.Errorf("%s already has the %s gateway; remove it first with sudo metis remove gateway %s --domain %s", domain, GatewayLabel(current.Backend()), current.Backend(), domain)
	}
	opts.Domain = domain
	var gateway state.Gateway
	var endpoint string
	var err error
	switch opts.Backend {
	case state.BackendCloudflare:
		gateway, endpoint, err = addCloudflare(ctx, in, opts)
	case state.BackendResend:
		gateway, endpoint, err = addResend(ctx, in, opts)
	case state.BackendSES:
		gateway, endpoint, err = addSES(ctx, in, opts)
	default:
		err = fmt.Errorf("%s is not a gateway backend", opts.Backend)
	}
	if err != nil {
		return err
	}
	if in.State.Components.Gateways == nil {
		in.State.Components.Gateways = map[string]state.Gateway{}
	}
	in.State.Components.Gateways[domain] = gateway
	return SetServerEntry(in, GatewayServersKey, ServerID(domain), GatewayEntry(opts.Backend, domain, endpoint))
}

func removalTarget(st *state.State, opts Options) (string, state.Gateway, error) {
	if len(st.Components.Gateways) == 0 {
		return "", state.Gateway{}, errors.New("gateway is not on")
	}
	domain := gateways.NormalizeDomain(opts.Domain)
	if domain == "" && opts.Backend == state.BackendResend {
		domain, _ = st.Components.ResendGateway()
	}
	if domain == "" {
		return "", state.Gateway{}, errors.New("pass --domain example.com")
	}
	gateway, ok := st.Components.Gateways[domain]
	if !ok || gateway.Backend() != opts.Backend {
		return "", state.Gateway{}, fmt.Errorf("no %s gateway on this server serves %s", GatewayLabel(opts.Backend), domain)
	}
	return domain, gateway, nil
}

func (gatewayComponent) CheckRemove(st *state.State, opts Options) error {
	_, _, err := removalTarget(st, opts)
	return err
}

func (gatewayComponent) Remove(ctx context.Context, in *Install, opts Options) error {
	domain, gateway, err := removalTarget(in.State, opts)
	if err != nil {
		return err
	}
	switch opts.Backend {
	case state.BackendCloudflare:
		err = removeCloudflare(ctx, in, domain, opts.Purge)
	case state.BackendResend:
		err = removeResend(ctx, in, gateway.Resend, opts.Purge)
	case state.BackendSES:
		err = removeSES(ctx, in, domain, gateway.SES, opts.Purge)
	}
	if err != nil {
		return err
	}
	delete(in.State.Components.Gateways, domain)
	if len(in.State.Components.Gateways) == 0 {
		in.State.Components.Gateways = nil
	}
	return SetServerEntry(in, GatewayServersKey, ServerID(domain), nil)
}

func PrintEntry(key string, entry map[string]any) {
	raw, _ := json.Marshal(entry)
	list, _ := json.Marshal([]map[string]any{entry})
	ui.Info("")
	ui.Info("Add this server under Dashboard → System, or store it with metis config set --env-file:")
	ui.Info("  %s", raw)
	ui.Info("  %s=%s", key, list)
}

func versionNote(ctx context.Context, track, version string) string {
	if version == "" {
		return version
	}
	ctx, cancel := context.WithTimeout(ctx, 3*time.Second)
	defer cancel()
	newest, err := gateways.Latest(ctx, track)
	if err != nil || newest == version || semver.Compare("v"+newest, "v"+version) <= 0 {
		return version
	}
	return version + ", " + newest + " is out: run metis add again to move it"
}

func cloudflareClient(ctx context.Context, required bool) (*cloudflare.Client, error) {
	client, set, err := cloudflare.FromEnv(ctx)
	if set || err != nil {
		return client, err
	}
	if !required {
		return nil, nil
	}
	token, err := ui.Secret(ctx, "Cloudflare API token", "Needs "+cloudflare.TokenPermissions+". Set "+cloudflare.TokenVariable+" to skip this question.")
	if err != nil {
		return nil, fmt.Errorf("%s is not set: %w", cloudflare.TokenVariable, err)
	}
	return cloudflare.New(ctx, token)
}

func PublishRecords(ctx context.Context, domain string, records []cloudflare.Record) error {
	client, err := cloudflareClient(ctx, false)
	if err != nil {
		return err
	}
	if client != nil {
		zone, zoneErr := client.Zone(ctx, domain)
		if zoneErr == nil {
			for _, record := range records {
				created, err := client.EnsureRecord(ctx, zone, record)
				if err != nil {
					return err
				}
				if created {
					progress("DNS " + record.String())
				}
			}
			return nil
		}
		ui.Warn("%v; add the records yourself", zoneErr)
	}
	ui.Info("Add these DNS records at your DNS provider:")
	for _, record := range records {
		ui.Info("  %s", record.String())
	}
	return nil
}

const cloudflareRequirements = "Needs: the domain's zone on this Cloudflare account, Workers Paid (Email Sending to any recipient), and Email Sending, which is in beta."

func CloudflareEnvFile(domain string) string {
	return "gateway-cloudflare-" + gateways.Slug(domain) + ".env"
}

func DeployCloudflare(ctx context.Context, opts Options, release, cacheDir, apiToken string) (cloudflare.Gateway, error) {
	ui.Info("%s", cloudflareRequirements)
	client, err := cloudflareClient(ctx, true)
	if err != nil {
		return cloudflare.Gateway{}, err
	}
	return client.DeployGateway(ctx, cloudflare.GatewayParams{
		Domain: opts.Domain, Addresses: opts.Addresses, Release: release, CacheDir: cacheDir, APIToken: apiToken,
	}, progress)
}

func addCloudflare(ctx context.Context, in *Install, opts Options) (state.Gateway, string, error) {
	env, err := in.EnvFile(CloudflareEnvFile(opts.Domain))
	if err != nil {
		return state.Gateway{}, "", err
	}
	if env.Value("API_TOKEN") == "" {
		env.Set("API_TOKEN", secrets.Hex(32))
	}
	release, err := gateways.Resolve(ctx, gateways.Cloudflare, opts.Version)
	if err != nil {
		return state.Gateway{}, "", err
	}
	deployed, err := DeployCloudflare(ctx, opts, release, filepath.Join(in.Dir, "cache"), env.Value("API_TOKEN"))
	if err != nil {
		return state.Gateway{}, "", err
	}
	return state.Gateway{Cloudflare: &state.GatewayCloudflare{
		AccountID: deployed.AccountID, ZoneID: deployed.ZoneID, D1ID: deployed.D1ID,
		Endpoint: deployed.Endpoint, Addresses: opts.Addresses, Version: release,
	}}, deployed.Endpoint, nil
}

func RemoveCloudflare(ctx context.Context, domain string, purge bool) error {
	client, err := cloudflareClient(ctx, true)
	if err != nil {
		return err
	}
	return client.RemoveGateway(ctx, domain, purge, progress)
}

func removeCloudflare(ctx context.Context, in *Install, domain string, purge bool) error {
	if err := RemoveCloudflare(ctx, domain, purge); err != nil {
		return err
	}
	in.RemoveEnvFile(CloudflareEnvFile(domain))
	return nil
}

func resendKey(ctx context.Context, stored string) (string, error) {
	if key := resend.KeyFromEnv(); key != "" {
		return key, nil
	}
	if stored != "" {
		return stored, nil
	}
	key, err := ui.Secret(ctx, "Resend API key", "A key with full access. Set "+resend.KeyVariable+" to skip this question.")
	if err != nil {
		return "", fmt.Errorf("%s is not set: %w", resend.KeyVariable, err)
	}
	return key, nil
}

type ResendDomain struct {
	Client *resend.Client
	Domain resend.Domain
	Key    string
}

func SetUpResendDomain(ctx context.Context, opts Options, storedKey string, extra []cloudflare.Record) (ResendDomain, error) {
	key, err := resendKey(ctx, storedKey)
	if err != nil {
		return ResendDomain{}, err
	}
	region := opts.Region
	if region == "" {
		region = resend.Regions[0]
	}
	if !slices.Contains(resend.Regions, region) {
		return ResendDomain{}, fmt.Errorf("--region takes %s", strings.Join(resend.Regions, ", "))
	}
	client := resend.New(key)
	domain, err := client.EnsureDomain(ctx, opts.Domain, region)
	if err != nil {
		return ResendDomain{}, err
	}
	progress("Resend domain " + domain.Name)
	records := slices.Clone(extra)
	for _, record := range domain.Records {
		records = append(records, cloudflare.Record{Type: record.Type, Name: record.Name, Value: record.Value, Priority: record.Priority})
	}
	if err := PublishRecords(ctx, opts.Domain, records); err != nil {
		return ResendDomain{}, err
	}
	if domain.Status != "verified" {
		if err := client.Verify(ctx, domain.ID); err != nil {
			return ResendDomain{}, fmt.Errorf("asking Resend to verify %s: %w", domain.Name, err)
		}
		ui.Info("Waiting for Resend to verify %s (up to 10 minutes)…", domain.Name)
		verified, err := client.WaitVerified(ctx, domain.ID, verifyEvery, verifyFor)
		if err != nil {
			var lines []string
			for _, record := range verified.Records {
				lines = append(lines, fmt.Sprintf("  %s %s: %s", record.Record, record.Name, record.Status))
			}
			return ResendDomain{}, fmt.Errorf("%w\n%s\nRun the same command again once DNS has spread", err, strings.Join(lines, "\n"))
		}
		domain = verified
	}
	progress("Resend verified " + domain.Name)
	return ResendDomain{Client: client, Domain: domain, Key: key}, nil
}

func createBucket(ctx context.Context, in *Install, keyID, secret, bucket string) error {
	addr, err := in.Stack.PublishedPort(ctx, "metis-objstore", "9000/tcp")
	if err != nil {
		return err
	}
	client := s3.New(s3.Options{
		BaseEndpoint: aws.String("http://" + addr),
		Region:       "us-east-1",
		UsePathStyle: true,
		Credentials:  credentials.NewStaticCredentialsProvider(keyID, secret, ""),
	})
	_, err = client.CreateBucket(ctx, &s3.CreateBucketInput{Bucket: aws.String(bucket)})
	if err != nil && !strings.Contains(err.Error(), "BucketAlreadyOwnedByYou") && !strings.Contains(err.Error(), "BucketAlreadyExists") {
		return fmt.Errorf("creating the bucket %s on objstore: %w", bucket, err)
	}
	return nil
}

func addResend(ctx context.Context, in *Install, opts Options) (state.Gateway, string, error) {
	if in.State.DomainHost() == "" {
		return state.Gateway{}, "", errors.New("the Resend gateway needs a public HTTPS address for its webhook; run metis domain set mail.example.com first")
	}
	domain := opts.Domain
	if served, _ := in.State.Components.ResendGateway(); served != "" && served != domain {
		return state.Gateway{}, "", fmt.Errorf("the Resend gateway already serves %s; remove it first with sudo metis remove gateway resend", served)
	}
	host := strings.ToLower(opts.Host)
	if host == "" {
		host = "resend." + in.State.DomainHost()
	}
	database := opts.Database
	if database == "" {
		database = "own"
	}
	blobs := opts.Blobs
	if blobs == "" {
		blobs = "dir"
	}
	if database != "own" && database != "stack" {
		return state.Gateway{}, "", errors.New("--database takes own or stack")
	}
	if database == "stack" && in.State.Components.Sqld == nil {
		return state.Gateway{}, "", errors.New("--database stack needs the server's sqld")
	}
	if blobs != "dir" && blobs != "objstore" {
		return state.Gateway{}, "", errors.New("--blobs takes dir or objstore")
	}
	if blobs == "objstore" && in.State.Components.Objstore == nil {
		return state.Gateway{}, "", errors.New("--blobs objstore needs metis add objstore first")
	}
	env, err := in.EnvFile(resendEnvFile)
	if err != nil {
		return state.Gateway{}, "", err
	}
	var extra []cloudflare.Record
	if !in.State.BehindProxy() {
		if ip, err := cloudflare.PublicIPv4(ctx); err == nil {
			extra = append(extra, cloudflare.Record{Type: "A", Name: host, Value: ip})
		}
	}
	opts.Domain = domain
	setUp, err := SetUpResendDomain(ctx, opts, env.Value("RESEND_API_KEY"), extra)
	if err != nil {
		return state.Gateway{}, "", err
	}
	if env.Value("API_TOKEN") == "" {
		env.Set("API_TOKEN", secrets.Hex(32))
	}
	env.Set("MAIL_DOMAIN", domain)
	env.Set("RESEND_API_KEY", setUp.Key)
	env.Set("POLL_INTERVAL_SEC", "300")
	if database == "own" {
		sqldEnv, err := in.EnvFile(sqldResendEnvFile)
		if err != nil {
			return state.Gateway{}, "", err
		}
		if sqldEnv.Value("SQLD_AUTH_JWT_KEY") == "" || !strings.HasPrefix(env.Value("DATABASE_URL"), "http://sqld-resend") {
			auth, err := secrets.NewSqldAuth()
			if err != nil {
				return state.Gateway{}, "", err
			}
			sqldEnv.Set("SQLD_AUTH_JWT_KEY", auth.JWTKey)
			env.Set("DATABASE_AUTH_TOKEN", auth.Token)
		}
		env.Set("DATABASE_URL", "http://sqld-resend:8080")
	} else {
		in.RemoveEnvFile(sqldResendEnvFile)
		env.Set("DATABASE_URL", StackResendDatabaseURL)
		env.Set("DATABASE_AUTH_TOKEN", in.Env.Value("DATABASE_AUTH_TOKEN"))
		in.Notice("The gateway's mail and tokens live on the server's sqld, so Undo last upgrade also rolls them back")
	}
	for _, key := range []string{"BLOB_ENDPOINT", "BLOB_BUCKET", "BLOB_KEY_ID", "BLOB_SECRET", "BLOB_DIR"} {
		env.Unset(key)
	}
	if blobs == "objstore" {
		objstoreEnv, err := in.EnvFile(objstoreEnvFile)
		if err != nil {
			return state.Gateway{}, "", err
		}
		keyID, secret := objstoreEnv.Value("RUSTFS_ACCESS_KEY"), objstoreEnv.Value("RUSTFS_SECRET_KEY")
		env.Set("BLOB_ENDPOINT", "http://objstore:9000")
		env.Set("BLOB_BUCKET", "gateway-resend")
		env.Set("BLOB_KEY_ID", keyID)
		env.Set("BLOB_SECRET", secret)
		in.Before = append(in.Before, func(ctx context.Context) error {
			return createBucket(ctx, in, keyID, secret, "gateway-resend")
		})
	} else {
		env.Set("BLOB_DIR", "/data/blobs")
	}
	_, previous := in.State.Components.ResendGateway()
	webhookID := ""
	if previous != nil && previous.Host == host && env.Value("RESEND_WEBHOOK_SECRET") != "" {
		webhookID = previous.WebhookID
	} else {
		if previous != nil && previous.WebhookID != "" {
			_ = setUp.Client.DeleteWebhook(ctx, previous.WebhookID)
		}
		webhook, err := setUp.Client.CreateWebhook(ctx, "https://"+host+"/webhooks/resend")
		if err != nil {
			return state.Gateway{}, "", fmt.Errorf("creating the Resend webhook: %w", err)
		}
		webhookID = webhook.ID
		env.Set("RESEND_WEBHOOK_SECRET", webhook.SigningSecret)
		progress("Resend webhook to https://" + host + "/webhooks/resend")
	}
	release, err := gateways.Resolve(ctx, gateways.Resend, opts.Version)
	if err != nil {
		return state.Gateway{}, "", err
	}
	apiToken := env.Value("API_TOKEN")
	in.After = append(in.After, func(ctx context.Context) error {
		if in.State.BehindProxy() {
			local := "http://" + net.JoinHostPort(in.State.LocalAddress(), strconv.Itoa(catalog.ResendPort))
			ui.Info("Waiting for the gateway to answer on %s…", local)
			return gateways.WaitHealthy(ctx, local, apiToken, 3*time.Minute)
		}
		ui.Info("Waiting for https://%s to answer (Caddy may first need a certificate)…", host)
		return gateways.WaitHealthy(ctx, "https://"+host, apiToken, 3*time.Minute)
	})
	return state.Gateway{Resend: &state.GatewayResend{
		Host: host, Database: database, Blobs: blobs, Version: release,
		ResendDomainID: setUp.Domain.ID, WebhookID: webhookID,
	}}, "https://" + host, nil
}

func removeResend(ctx context.Context, in *Install, gateway *state.GatewayResend, purge bool) error {
	env, err := in.EnvFile(resendEnvFile)
	if err != nil {
		return err
	}
	if key := env.Value("RESEND_API_KEY"); key != "" && gateway.WebhookID != "" {
		if err := resend.New(key).DeleteWebhook(ctx, gateway.WebhookID); err != nil {
			return fmt.Errorf("deleting the Resend webhook: %w", err)
		}
		progress("Deleted the Resend webhook")
	}
	in.RemoveEnvFile(resendEnvFile)
	if purge {
		in.Purge = append(in.Purge, "metis-gateway-resend")
		if gateway.Database == "own" {
			in.Purge = append(in.Purge, "metis-sqld-resend")
		} else {
			adminKey := in.Env.Value("SQLD_ADMIN_KEY")
			in.After = append(in.After, func(ctx context.Context) error {
				addr, err := in.Stack.PublishedPort(ctx, sqld.Container, sqld.AdminPort)
				if err != nil {
					return err
				}
				return sqld.DeleteNamespace(ctx, addr, adminKey, sqld.ResendNamespace)
			})
		}
	}
	if gateway.Database == "own" {
		in.RemoveEnvFile(sqldResendEnvFile)
	}
	return nil
}

func SESEnvFile(domain string) string {
	return "gateway-ses-" + gateways.Slug(domain) + ".env"
}

func DeploySES(ctx context.Context, opts Options, release, cacheDir, apiToken, website, contact string) (*ses.Client, ses.Gateway, error) {
	if opts.Region == "" {
		return nil, ses.Gateway{}, fmt.Errorf("pass --region, one of %s", strings.Join(ses.ReceivingRegions, ", "))
	}
	if opts.DatabaseURL == "" {
		return nil, ses.Gateway{}, errors.New("pass --database-url and --database-token: a libSQL database Lambda can reach over the internet, such as Turso")
	}
	client, err := ses.New(ctx, opts.Region)
	if err != nil {
		return nil, ses.Gateway{}, err
	}
	progress(fmt.Sprintf("AWS account %s, %s", client.Account, client.Region))
	schema, err := gateways.SourceFile(ctx, gateways.SES, release, "apps/gateway-ses/schema.sql")
	if err != nil {
		return nil, ses.Gateway{}, err
	}
	if err := ses.ApplySchema(ctx, opts.DatabaseURL, opts.DatabaseToken, string(schema)); err != nil {
		return nil, ses.Gateway{}, err
	}
	progress("Database schema")
	records, verified, err := client.Identity(ctx, opts.Domain)
	if err != nil {
		return nil, ses.Gateway{}, err
	}
	if err := PublishRecords(ctx, opts.Domain, records); err != nil {
		return nil, ses.Gateway{}, err
	}
	if !verified {
		ui.Info("Waiting for SES to verify %s (up to 10 minutes)…", opts.Domain)
		if err := client.WaitVerified(ctx, opts.Domain, verifyEvery, verifyFor); err != nil {
			return nil, ses.Gateway{}, fmt.Errorf("%w\nRun the same command again once DNS has spread", err)
		}
	}
	progress("SES verified " + opts.Domain)
	production, err := client.ProductionAccess(ctx)
	if err != nil {
		return nil, ses.Gateway{}, err
	}
	if !production {
		ui.Warn("SES in %s is in the sandbox: it sends only to verified addresses, at most 200 messages per 24 hours and 1 per second.", client.Region)
		ask, err := ui.Confirm(ctx, "Ask AWS for production access now?", "AWS answers within 96 hours; mail still arrives meanwhile.", false)
		if err == nil && ask {
			if err := client.RequestProductionAccess(ctx, website, contact); err != nil {
				ui.Warn("The request failed (%v); ask from the SES console's Account dashboard", err)
			} else {
				progress("Asked AWS for production access")
			}
		}
	}
	deployed, err := client.Deploy(ctx, ses.Params{
		Domain: opts.Domain, Release: release, CacheDir: cacheDir,
		DatabaseURL: opts.DatabaseURL, DatabaseToken: opts.DatabaseToken, APIToken: apiToken,
	}, progress)
	return client, deployed, err
}

func addSES(ctx context.Context, in *Install, opts Options) (state.Gateway, string, error) {
	domain := opts.Domain
	env, err := in.EnvFile(SESEnvFile(domain))
	if err != nil {
		return state.Gateway{}, "", err
	}
	if env.Value("API_TOKEN") == "" {
		env.Set("API_TOKEN", secrets.Hex(32))
	}
	website := "https://" + domain
	if origin := AppOrigin(in); origin != "" {
		website = origin
	}
	release, err := gateways.Resolve(ctx, gateways.SES, opts.Version)
	if err != nil {
		return state.Gateway{}, "", err
	}
	client, deployed, err := DeploySES(ctx, opts, release, filepath.Join(in.Dir, "cache"), env.Value("API_TOKEN"), website, in.Env.Value("METIS_OWNER_EMAIL"))
	if err != nil {
		return state.Gateway{}, "", err
	}
	return state.Gateway{SES: &state.GatewaySES{
		Region: client.Region, Account: client.Account, Endpoint: deployed.Endpoint, RuleSet: deployed.RuleSet, Version: release,
	}}, deployed.Endpoint, nil
}

func RemoveSES(ctx context.Context, domain, region string, purge bool) error {
	client, err := ses.New(ctx, region)
	if err != nil {
		return err
	}
	return client.Remove(ctx, domain, purge, progress)
}

func removeSES(ctx context.Context, in *Install, domain string, gateway *state.GatewaySES, purge bool) error {
	if err := RemoveSES(ctx, domain, gateway.Region, purge); err != nil {
		return err
	}
	in.RemoveEnvFile(SESEnvFile(domain))
	return nil
}

type GatewayAccess struct {
	Endpoint   string
	AdminToken string
}

func FindGateway(in *Install, domain string) (GatewayAccess, error) {
	domain = gateways.NormalizeDomain(domain)
	gateway := in.State.Components.Gateways[domain]
	file := ""
	endpoint := ""
	switch {
	case gateway.Cloudflare != nil:
		file, endpoint = CloudflareEnvFile(domain), gateway.Cloudflare.Endpoint
	case gateway.SES != nil:
		file, endpoint = SESEnvFile(domain), gateway.SES.Endpoint
	case gateway.Resend != nil:
		file, endpoint = resendEnvFile, "https://"+gateway.Resend.Host
	default:
		return GatewayAccess{}, fmt.Errorf("no gateway on this server serves %s", domain)
	}
	env, err := in.EnvFile(file)
	if err != nil {
		return GatewayAccess{}, err
	}
	return GatewayAccess{Endpoint: endpoint, AdminToken: env.Value("API_TOKEN")}, nil
}
