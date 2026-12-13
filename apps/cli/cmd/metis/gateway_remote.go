package main

import (
	"errors"

	"github.com/trymetis/metis/apps/cli/internal/components"
	"github.com/trymetis/metis/apps/cli/internal/gateways"
	"github.com/trymetis/metis/apps/cli/internal/ui"
)

func remoteGatewayDomain(raw string) (string, error) {
	domain := gateways.NormalizeDomain(raw)
	if domain == "" {
		return "", errors.New("pass --domain example.com")
	}
	return domain, nil
}

func printRemoteGateway(backend, domain, endpoint, apiToken string) {
	ui.Info("")
	ui.Info("The gateway's admin token (API_TOKEN), shown once; metis gateway token needs it:")
	ui.Info("  %s", apiToken)
	components.PrintEntry(components.GatewayServersKey, components.GatewayEntry(backend, domain, endpoint))
}

func printRemoteGatewayRemoved(domain string) {
	ui.Info("Remove the server %s from Dashboard → System, or drop it from %s.", components.ServerID(domain), components.GatewayServersKey)
}
