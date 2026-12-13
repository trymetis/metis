import { gatewayHealth, gatewayTarget } from "@/mail/providers/gateway-client";

import type { CredentialProviderDriver } from "../types";
import { createCredentialDriver } from "./credential";

export const gatewayDriver: CredentialProviderDriver = createCredentialDriver({
  provider: "gateway",
  label: "Mail gateway",
  async verify(credentials, email) {
    const address = email.trim().toLowerCase();
    if (!address.endsWith(`@${credentials.domain}`)) {
      throw new Error(`This server only accepts @${credentials.domain} addresses.`);
    }

    const { domain, address: tokenAddress } = await gatewayHealth(gatewayTarget(credentials));
    if (domain && domain.toLowerCase() !== credentials.domain) {
      throw new Error(
        `That server serves @${domain}, but it is configured here for @${credentials.domain}.`,
      );
    }
    if (!tokenAddress) {
      throw new Error(
        "That is the gateway's admin token, not a mailbox token. Ask whoever runs the gateway for this address's mailbox token and use that instead.",
      );
    }
    if (tokenAddress.toLowerCase() !== address) {
      throw new Error(`That token is scoped to ${tokenAddress}, not ${address}.`);
    }
  },
});
