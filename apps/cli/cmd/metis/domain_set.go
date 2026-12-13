package main

import (
	"strings"

	"github.com/spf13/cobra"

	"github.com/trymetis/metis/apps/cli/internal/cloudflare"
	"github.com/trymetis/metis/apps/cli/internal/components"
	"github.com/trymetis/metis/apps/cli/internal/state"
	"github.com/trymetis/metis/apps/cli/internal/ui"
)

func newDomainSetCommand() *cobra.Command {
	yes := false
	behindProxy := false
	listen := ""
	cmd := &cobra.Command{
		Use:   "set HOST",
		Short: "Serve Metis on a domain with HTTPS",
		Args:  cobra.ExactArgs(1),
		RunE: func(cmd *cobra.Command, args []string) error {
			caddy, _ := components.Get("caddy")
			host := strings.ToLower(strings.TrimSuffix(args[0], "."))
			if err := validHost(host); err != nil {
				return err
			}
			opts := components.Options{Domain: host, Proxy: behindProxy, Listen: listen}
			previous := ""
			if st, err := state.Load(detected.InstallDir); err == nil {
				previous = st.DomainHost()
			}
			if err := change(cmd.Context(), yes, nil, func(in *components.Install) error {
				return caddy.Add(cmd.Context(), in, opts)
			}); err != nil {
				return err
			}
			if behindProxy {
				ui.Done("Metis is served on https://%s once your proxy or tunnel forwards it", host)
				printInstalledRoutes()
			} else {
				if ip, err := cloudflare.PublicIPv4(cmd.Context()); err == nil {
					if err := components.PublishRecords(cmd.Context(), host, []cloudflare.Record{{Type: "A", Name: host, Value: ip}}); err != nil {
						ui.Warn("%v", err)
					}
				}
				ui.Done("Metis is served on https://%s once its DNS points at this server", host)
			}
			if previous != host {
				ui.Warn("%s", passkeysTiedToAddress)
			}
			return nil
		},
	}
	cmd.Flags().BoolVar(&yes, "yes", false, "go ahead without asking")
	cmd.Flags().BoolVar(&behindProxy, "behind-proxy", false, "your own proxy or tunnel serves HTTPS for the domain, so Caddy does not run")
	cmd.Flags().StringVar(&listen, "listen", "", "with --behind-proxy: the IP address the app listens on (default 127.0.0.1)")
	return cmd
}
