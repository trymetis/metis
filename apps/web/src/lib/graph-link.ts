import type { Client } from "@microsoft/microsoft-graph-client";

import { BadRequestError } from "./errors/bad-request";

const GRAPH_ORIGIN = "https://graph.microsoft.com";

function isGraphLink(link: string): boolean {
  try {
    return new URL(link).origin === GRAPH_ORIGIN;
  } catch {
    return false;
  }
}

export async function followGraphLink<T>(client: Client, link: string): Promise<T> {
  if (!isGraphLink(link)) {
    throw new BadRequestError("That page link expired. Reload the page.");
  }
  const page: T = await client.api(link).get();
  return page;
}
