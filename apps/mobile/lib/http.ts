import { USER_AGENT_TOKEN } from "@metis/shell-core/links";
import { nativeApplicationVersion } from "expo-application";
import { Platform } from "react-native";
import { z } from "zod";

function platformPart(): string {
  const version = String(Platform.Version);
  if (Platform.OS === "android") return `Linux; Android ${version}`;
  if (Platform.OS === "ios") {
    const device = Platform.isPad ? "iPad" : "iPhone";
    return `${device}; CPU ${device} OS ${version.replaceAll(".", "_")} like Mac OS X`;
  }
  return Platform.OS;
}

const USER_AGENT = `Mozilla/5.0 (${platformPart()}) ${USER_AGENT_TOKEN}/${nativeApplicationVersion ?? "0"}`;

export interface JsonResponse {
  status: number;
  json: unknown;
  retryAfter: number | null;
}

export async function requestJson(
  method: "GET" | "POST",
  url: string,
  body?: unknown,
): Promise<JsonResponse> {
  const headers: Record<string, string> = {
    Accept: "application/json",
    Origin: new URL(url).origin,
    "User-Agent": USER_AGENT,
  };
  if (body !== undefined) headers["Content-Type"] = "application/json";
  const response = await fetch(url, {
    method,
    headers,
    credentials: "include",
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const text = await response.text();
  let json: unknown = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = null;
  }

  const retryHeader =
    response.headers.get("x-retry-after") ?? response.headers.get("retry-after") ?? null;
  const retryAfter = retryHeader === null ? null : Number(retryHeader);
  return {
    status: response.status,
    json,
    retryAfter: retryAfter !== null && Number.isFinite(retryAfter) ? retryAfter : null,
  };
}

const errorSchema = z.object({ message: z.string() });

export function errorMessage(response: JsonResponse, fallback: string): string {
  return errorSchema.safeParse(response.json).data?.message ?? fallback;
}
