package components

import (
	"context"
	"errors"
	"fmt"
	"net"
	"net/netip"
	"strconv"

	"github.com/trymetis/metis/apps/cli/internal/caddy"
	"github.com/trymetis/metis/apps/cli/internal/catalog"
	"github.com/trymetis/metis/apps/cli/internal/state"
)

type Route struct {
	Host    string
	Address string
}

func ProxyRoutes(st *state.State) []Route {
	if !st.BehindProxy() {
		return nil
	}
	ports := map[string]int{
		caddy.AppUpstream: st.AppPort,
		"gateway-resend:" + strconv.Itoa(catalog.ResendPort): catalog.ResendPort,
		"objstore:" + strconv.Itoa(catalog.StoragePort):      catalog.StoragePort,
	}
	var routes []Route
	for _, site := range caddy.Public(st) {
		routes = append(routes, Route{Host: site.Host, Address: net.JoinHostPort(st.ListenAddress(), strconv.Itoa(ports[site.Upstream]))})
	}
	return routes
}

func ListenAddress(raw string) (string, error) {
	if raw == "" {
		return "", nil
	}
	address, err := netip.ParseAddr(raw)
	if err != nil || address.Zone() != "" {
		return "", fmt.Errorf("--listen takes an IP address such as 192.168.1.10 or 0.0.0.0, not %s", raw)
	}
	if address.String() == state.Loopback {
		return "", nil
	}
	return address.String(), nil
}

func setDomain(ctx context.Context, in *Install, opts Options) error {
	if opts.Domain == "" {
		return errors.New("caddy serves a domain; run metis domain set HOST")
	}
	if opts.Listen != "" && !opts.Proxy {
		return errors.New("--listen needs --behind-proxy; with Caddy the app listens on 127.0.0.1 only")
	}
	listen, err := ListenAddress(opts.Listen)
	if err != nil {
		return err
	}
	in.State.Domain = &state.Domain{Host: opts.Domain, Proxy: opts.Proxy, Listen: listen}
	if opts.Proxy {
		in.State.Components.Caddy = nil
	} else {
		in.State.Components.Caddy = &state.Caddy{}
	}
	in.Env.Set("METIS_DOMAIN", opts.Domain)
	in.Env.Set("BETTER_AUTH_URL", "https://"+opts.Domain)
	if objstore := in.State.Components.Objstore; objstore != nil && objstore.Direct {
		if err := (objstoreComponent{}).Add(ctx, in, Options{DataDir: objstore.DataDir, Direct: true}); err != nil {
			return err
		}
	}
	return nil
}

func removeDomain(in *Install, purge bool) error {
	if objstore := in.State.Components.Objstore; objstore != nil && objstore.Direct {
		return errors.New("objstore --direct serves files from a public host on the domain; run metis add objstore without --direct first")
	}
	if _, resend := in.State.Components.ResendGateway(); resend != nil {
		return errors.New("the Resend gateway needs a public HTTPS address; run metis remove gateway resend first")
	}
	in.State.Domain = nil
	in.State.Components.Caddy = nil
	in.Env.Unset("METIS_DOMAIN")
	in.Env.Set("BETTER_AUTH_URL", "http://localhost:"+strconv.Itoa(in.State.AppPort))
	if purge {
		in.Purge = append(in.Purge, "metis-caddy-data", "metis-caddy-config")
	}
	return nil
}
