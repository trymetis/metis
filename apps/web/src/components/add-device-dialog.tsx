"use client";

import { formatPairCode, pairPayload } from "@metis/shell-core/pair";
import { Button } from "@metis/ui/components/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@metis/ui/components/dialog";
import { useQuery } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import QRCode from "qrcode";
import { useEffect, useEffectEvent, useState } from "react";
import { z } from "zod";

import { TwoFactorInput } from "@/components/two-factor-input";
import { useTwoFactorCode } from "@/hooks/use-two-factor-code";
import { orpc } from "@/lib/orpc";
import { rateLimitMessage } from "@/lib/rate-limit-message";

const STATUS_POLL_MS = 2_000;

const pairingSchema = z.object({
  pairingId: z.string(),
  token: z.string(),
  code: z.string(),
  server: z.string(),
  expiresAt: z.string(),
});
type Pairing = z.infer<typeof pairingSchema>;

const statusSchema = z.discriminatedUnion("state", [
  z.object({ state: z.literal("pending") }),
  z.object({ state: z.literal("expired") }),
  z.object({ state: z.literal("linked"), device: z.string(), sessionId: z.string() }),
]);
type PairingStatus = z.infer<typeof statusSchema>;

const errorSchema = z.object({ message: z.string().optional() });

async function failureMessage(res: Response, fallback: string): Promise<string> {
  const wait = res.status === 429 ? Number(res.headers.get("X-Retry-After")) : NaN;
  if (Number.isFinite(wait) && wait > 0) return rateLimitMessage(wait);

  const body = errorSchema.safeParse(await res.json().catch(() => null)).data;
  return body?.message ?? fallback;
}

async function createPairing(code: string): Promise<Pairing> {
  const res = await fetch("/api/auth/native/pair", {
    method: "POST",
    headers: { "content-type": "application/json", "x-totp-code": code },
    body: "{}",
  });

  if (!res.ok) throw new Error(await failureMessage(res, "Could not create a code"));
  return pairingSchema.parse(await res.json());
}

async function pairingStatus(pairingId: string): Promise<PairingStatus> {
  const params = new URLSearchParams({ pairingId });
  const res = await fetch(`/api/auth/native/pair/status?${params.toString()}`);

  if (!res.ok) throw new Error(await failureMessage(res, "Could not check the code"));
  return statusSchema.parse(await res.json());
}

function cancelPairing(pairingId: string) {
  void fetch("/api/auth/native/pair/cancel", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ pairingId }),
  }).catch(() => undefined);
}

export function AddDeviceDialog({
  open,
  onOpenChange,
  onLinked,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onLinked: () => Promise<void>;
}) {
  const code = useTwoFactorCode();

  const [pairing, setPairing] = useState<Pairing | null>(null);
  const [qr, setQr] = useState<{ token: string; url: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [removed, setRemoved] = useState(false);

  const [now, setNow] = useState(0);
  const secondsLeft = pairing
    ? Math.max(0, Math.ceil((Date.parse(pairing.expiresAt) - now) / 1_000))
    : 0;

  useEffect(() => {
    if (!pairing) return;

    const id = setInterval(() => setNow(Date.now()), 1_000);
    return () => clearInterval(id);
  }, [pairing]);

  const status = useQuery({
    queryKey: ["native-pairing", pairing?.pairingId],
    queryFn: () => pairingStatus(pairing?.pairingId ?? ""),
    enabled: open && pairing !== null,
    refetchInterval: (query) =>
      query.state.data?.state === "pending" || query.state.data === undefined
        ? STATUS_POLL_MS
        : false,
    gcTime: 0,
  });

  const linked = status.data?.state === "linked" ? status.data : null;
  const expired = !linked && (status.data?.state === "expired" || (pairing && secondsLeft === 0));

  useEffect(() => {
    if (!pairing) return;

    QRCode.toDataURL(pairPayload(pairing.server, pairing.token), { width: 220, margin: 1 }).then(
      (url) => setQr({ token: pairing.token, url }),
      () => setQr(null),
    );
  }, [pairing]);

  const linkedSessionId = linked?.sessionId ?? null;
  const announceLinked = useEffectEvent(() => void onLinked());

  useEffect(() => {
    if (linkedSessionId) announceLinked();
  }, [linkedSessionId]);

  function reset() {
    code.reset();
    setPairing(null);
    setQr(null);
    setError(null);
    setRemoved(false);
  }

  function close() {
    if (pairing && !linked && !expired) cancelPairing(pairing.pairingId);

    reset();
    onOpenChange(false);
  }

  async function showCode(e: React.SubmitEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setError(null);

    try {
      const created = await createPairing(code.value);
      setNow(Date.now());
      setPairing(created);
      code.reset();
    } catch (err) {
      code.clearSpentCode();
      setError(err instanceof Error ? err.message : "Could not create a code");
    } finally {
      setBusy(false);
    }
  }

  async function remove(sessionId: string) {
    setBusy(true);
    setError(null);

    try {
      await orpc.user.revokeSession({ sessionId });
      setRemoved(true);
      await onLinked();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not sign that device out");
    } finally {
      setBusy(false);
    }
  }

  const qrDataUrl = pairing && qr?.token === pairing.token ? qr.url : null;

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next && !busy) close();
      }}
    >
      <DialogContent className="max-w-sm">
        {!pairing ? (
          <form onSubmit={showCode} className="flex flex-col gap-4">
            <DialogHeader>
              <DialogTitle>Add a device</DialogTitle>
              <DialogDescription>
                Sign in the Metis desktop or mobile app with a code from here, without signing in
                through a browser. Confirm it&rsquo;s you to show the code.
              </DialogDescription>
            </DialogHeader>
            <TwoFactorInput autoFocus field={code.field} disabled={busy} />
            {error && <p className="text-center text-[12px] text-destructive-text">{error}</p>}
            <DialogFooter>
              <Button type="submit" disabled={busy || !code.complete} className="w-full">
                {busy && <Loader2 className="size-4 animate-spin" />}
                Show code
              </Button>
            </DialogFooter>
          </form>
        ) : linked ? (
          <div className="flex flex-col gap-4">
            <DialogHeader>
              <DialogTitle>{removed ? "Device signed out" : "Device added"}</DialogTitle>
              <DialogDescription>
                {removed
                  ? `${linked.device} is signed out again.`
                  : `${linked.device} is signed in. If that wasn't you, sign it out now.`}
              </DialogDescription>
            </DialogHeader>
            {error && <p className="text-center text-[12px] text-destructive-text">{error}</p>}
            <DialogFooter>
              {!removed && (
                <Button
                  variant="outline"
                  className="text-destructive-text"
                  disabled={busy}
                  onClick={() => void remove(linked.sessionId)}
                >
                  {busy && <Loader2 className="size-4 animate-spin" />}
                  Sign out
                </Button>
              )}
              <Button disabled={busy} onClick={close}>
                Done
              </Button>
            </DialogFooter>
          </div>
        ) : expired ? (
          <div className="flex flex-col gap-4">
            <DialogHeader>
              <DialogTitle>Code expired</DialogTitle>
              <DialogDescription>
                No device used the code in time. Get a new one to try again.
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button variant="outline" onClick={close}>
                Close
              </Button>
              <Button onClick={reset}>New code</Button>
            </DialogFooter>
          </div>
        ) : (
          <div className="flex flex-col items-center gap-4">
            <DialogHeader className="w-full">
              <DialogTitle>Add a device</DialogTitle>
              <DialogDescription>
                In the Metis app on the other device, choose Sign in with another device, then scan
                this code or type the one below it.
              </DialogDescription>
            </DialogHeader>
            <div className="rounded-lg border border-border bg-white p-3">
              {qrDataUrl ? (
                // oxlint-disable-next-line nextjs/no-img-element --data URL QR code
                <img src={qrDataUrl} alt="QR code for adding a device" width={220} height={220} />
              ) : (
                <div className="size-55 animate-pulse rounded bg-panel" />
              )}
            </div>
            <p
              aria-label="Device code"
              className="font-mono text-2xl font-medium tracking-[0.2em] text-foreground slashed-zero"
            >
              {formatPairCode(pairing.code)}
            </p>
            <p className="text-center text-[12px] text-faint">
              Expires in {secondsLeft} {secondsLeft === 1 ? "second" : "seconds"}. Anyone with this
              code can sign in as you until then, so never send it to anyone.
            </p>
            <DialogFooter className="w-full">
              <Button variant="outline" className="w-full" onClick={close}>
                Cancel
              </Button>
            </DialogFooter>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
