package main

import (
	"net/netip"

	"github.com/trymetis/metis/apps/cli/internal/components"
	"github.com/trymetis/metis/apps/cli/internal/state"
	"github.com/trymetis/metis/apps/cli/internal/ui"
)

func printRoutes(st *state.State) {
	routes := components.ProxyRoutes(st)
	if len(routes) == 0 {
		return
	}
	ui.Info("Your proxy or tunnel serves HTTPS and forwards each host over plain HTTP:")
	for _, route := range routes {
		ui.Info("  https://%s → http://%s", route.Host, route.Address)
	}
	if address, err := netip.ParseAddr(st.ListenAddress()); err == nil && !address.IsLoopback() {
		ui.Warn("These addresses answer over plain HTTP to anyone who can reach %s; let only your proxy reach them.", st.ListenAddress())
	}
}

func printInstalledRoutes() {
	if st, err := state.Load(detected.InstallDir); err == nil {
		printRoutes(st)
	}
}
