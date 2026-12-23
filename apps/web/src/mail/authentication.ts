export const AUTH_METHODS = ["spf", "dkim", "dmarc"] as const;
export type AuthMethod = (typeof AUTH_METHODS)[number];

export const AUTH_LABELS: Record<AuthMethod, string> = { spf: "SPF", dkim: "DKIM", dmarc: "DMARC" };

export interface AuthenticationResults {
  reportedBy: string | null;
  results: Record<AuthMethod, string | null>;
}

export function authenticationResults(value: string | undefined): AuthenticationResults {
  const [head = "", ...rest] = (value ?? "").split(";");
  const body = rest.join(";");
  const result = (method: AuthMethod) =>
    new RegExp(`(?:^|[\\s;])${method}\\s*=\\s*([a-z]+)`, "i").exec(body)?.[1]?.toLowerCase() ??
    null;
  return {
    reportedBy: head.trim().split(/\s+/)[0] || null,
    results: { spf: result("spf"), dkim: result("dkim"), dmarc: result("dmarc") },
  };
}
