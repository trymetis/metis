import {
  acquireRelaySlot,
  contentDisposition,
  RELAY_BUSY,
  RelayLimitError,
  relayMaxBytes,
  relayStream,
  relayTooLarge,
} from "@/drive/relay";
import { verifyRelayRequest } from "@/drive/relay-signature";
import { failureStatus } from "@/lib/errors/provider-error";
import { sanitizeError } from "@/lib/errors/sanitize-error";
import { maintenanceResponse } from "@/maintenance/response";
import { relayRead, relayWrite } from "@/ops/drive";
import { rateLimit, tooManyRequests } from "@/services/rate-limit";
import { RATE_LIMITS } from "@/services/rate-limits";
import type { DriveStream } from "@/types/drive";

const INVALID_LINK = "This link is invalid or has expired";
const DRIVE_NOT_FOUND = "Drive not found";

function relayLimitIn(err: unknown): RelayLimitError | null {
  let current: unknown = err;
  for (let depth = 0; depth < 4 && current; depth += 1) {
    if (current instanceof RelayLimitError) return current;
    current = (current as { cause?: unknown }).cause;
  }
  return null;
}

function closing(res: Response): Response {
  const headers = new Headers(res.headers);
  headers.set("connection", "close");
  return new Response(res.body, { status: res.status, headers });
}

function refuse(status: number, error: string): Response {
  return closing(Response.json({ error }, { status }));
}

export async function GET(request: Request) {
  const closed = maintenanceResponse(false, request.url);
  if (closed) return closed;

  const grant = await verifyRelayRequest("GET", new URL(request.url));
  if (!grant) return Response.json({ error: INVALID_LINK }, { status: 403 });

  const rl = await rateLimit(grant.userId, RATE_LIMITS.driveRelayDownload);
  if (!rl.ok) return tooManyRequests(rl);

  const release = acquireRelaySlot(grant.userId);
  if (!release) return Response.json({ error: RELAY_BUSY }, { status: 429 });

  let opened: DriveStream;
  try {
    const found = await relayRead(grant, request.signal);
    if (!found) {
      release();
      return Response.json({ error: DRIVE_NOT_FOUND }, { status: 404 });
    }
    opened = found;
  } catch (err) {
    release();
    console.error("[drive-relay]", err);
    return Response.json({ error: sanitizeError(err) }, { status: failureStatus(err) });
  }

  if (opened.size !== null && opened.size > relayMaxBytes()) {
    await opened.body.cancel().catch(() => {});
    opened.release();
    release();
    return Response.json({ error: relayTooLarge().message }, { status: 413 });
  }

  const body = relayStream(opened.body, relayMaxBytes(), () => {
    opened.release();
    release();
  });

  const headers = new Headers({
    "Content-Type": opened.mimeType ?? "application/octet-stream",
    "Content-Disposition": contentDisposition(opened.name),
    "Cache-Control": "private, no-store",
  });
  if (opened.size !== null) {
    headers.set("Content-Length", String(opened.size));
  }
  return new Response(body, { headers });
}

export async function PUT(request: Request) {
  const closed = maintenanceResponse(false, request.url);
  if (closed) return closing(closed);

  const grant = await verifyRelayRequest("PUT", new URL(request.url));
  if (!grant) return refuse(403, INVALID_LINK);

  const rl = await rateLimit(grant.userId, RATE_LIMITS.driveRelayUpload);
  if (!rl.ok) return closing(tooManyRequests(rl));

  const declared = Number(request.headers.get("content-length") ?? "");
  if (Number.isFinite(declared) && declared > relayMaxBytes()) {
    return refuse(413, relayTooLarge().message);
  }

  const release = acquireRelaySlot(grant.userId);
  if (!release) return refuse(429, RELAY_BUSY);

  const source = request.body ?? new ReadableStream<Uint8Array>();
  const body = relayStream(source, relayMaxBytes(), release);

  try {
    const written = await relayWrite(
      grant,
      {
        parentId: grant.query.parent ?? null,
        name: grant.key,
        size: Number.isFinite(declared) ? declared : 0,
        mime: request.headers.get("content-type") ?? "application/octet-stream",
      },
      body,
      request.signal,
    );
    if (!written) return refuse(404, DRIVE_NOT_FOUND);
    return new Response(null, { status: 200 });
  } catch (err) {
    const limit = relayLimitIn(err);
    if (limit) return refuse(413, limit.message);
    console.error("[drive-relay]", err);
    return refuse(502, sanitizeError(err));
  } finally {
    await body.cancel().catch(() => {});
    release();
  }
}
