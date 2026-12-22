import { PAIR_PAYLOAD_SCHEME, type PairRequest } from "@metis/shell-core/pair";
import { Button } from "@metis/ui/components/button";
import { Input } from "@metis/ui/components/input";
import { Label } from "@metis/ui/components/label";
import jsQR from "jsqr";
import { type FormEvent, useEffect, useEffectEvent, useRef, useState } from "react";

import { mount, queryParam } from "../mount";
import { Screen, ScreenError, ScreenLinks, ScreenNote, useServer } from "../screen";

const SCAN_INTERVAL_MS = 250;
const LABEL = "text-xs font-medium tracking-[1.5px] text-muted-foreground uppercase";

type Confirm = { kind: "server" | "switch"; server: string; request: PairRequest };

function hostOf(server: string): string {
  try {
    return new URL(server).host;
  } catch {
    return server;
  }
}

async function cameraPresent(): Promise<boolean> {
  try {
    const devices = await navigator.mediaDevices.enumerateDevices();
    return devices.some((device) => device.kind === "videoinput");
  } catch {
    return false;
  }
}

function Scanner({
  onScan,
  onError,
}: {
  onScan: (text: string) => void;
  onError: (message: string) => void;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [note, setNote] = useState<string | null>(null);

  const scanned = useEffectEvent((text: string) => onScan(text));
  const failed = useEffectEvent((message: string) => onError(message));

  useEffect(() => {
    let stream: MediaStream | null = null;
    let timer: number | undefined;
    let stopped = false;

    const canvas = document.createElement("canvas");
    const context = canvas.getContext("2d", { willReadFrequently: true });

    function scan() {
      const video = videoRef.current;
      if (stopped || !video || !context) return;

      if (video.readyState >= video.HAVE_ENOUGH_DATA && video.videoWidth > 0) {
        canvas.width = video.videoWidth;
        canvas.height = video.videoHeight;
        context.drawImage(video, 0, 0, canvas.width, canvas.height);

        const frame = context.getImageData(0, 0, canvas.width, canvas.height);
        const found = jsQR(frame.data, frame.width, frame.height, {
          inversionAttempts: "dontInvert",
        });

        if (found?.data.startsWith(PAIR_PAYLOAD_SCHEME)) {
          stopped = true;
          scanned(found.data);
          return;
        }

        if (found) setNote("That QR code isn't a Metis device code.");
      }

      timer = window.setTimeout(scan, SCAN_INTERVAL_MS);
    }

    navigator.mediaDevices
      .getUserMedia({ video: { facingMode: "user" }, audio: false })
      .then(async (opened) => {
        stream = opened;
        if (stopped) return;

        const video = videoRef.current;
        if (!video) return;

        video.srcObject = opened;
        await video.play();
        scan();
      })
      .catch(() => {
        failed("The camera isn't available. Type the code instead.");
      });

    return () => {
      stopped = true;
      window.clearTimeout(timer);
      for (const track of stream?.getTracks() ?? []) track.stop();
    };
  }, []);

  return (
    <div className="flex flex-col gap-2">
      <video
        ref={videoRef}
        muted
        playsInline
        aria-label="Camera preview"
        className="aspect-video w-full -scale-x-100 rounded-lg border border-border bg-black object-cover"
      />
      <ScreenNote message={note ?? "Point the camera at the QR code on your other device."} />
    </div>
  );
}

function Pair() {
  const saved = useServer();

  const [hasCamera, setHasCamera] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [address, setAddress] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(queryParam("error"));
  const [confirm, setConfirm] = useState<Confirm | null>(null);

  useEffect(() => {
    void cameraPresent().then(setHasCamera);
  }, []);

  async function submit(request: PairRequest) {
    setError(null);
    setBusy(true);
    const result = await window.metis.pair(request);
    setBusy(false);

    if (result.ok) return;

    if ("confirm" in result) {
      setConfirm({ kind: result.confirm, server: result.server, request });
      return;
    }

    setError(result.error);
  }

  function submitCode(event: FormEvent) {
    event.preventDefault();
    void submit({ text: code, ...(saved ? {} : { server: address }) });
  }

  const onScan = (text: string) => {
    setScanning(false);
    void submit({ text });
  };

  const onScanError = (message: string) => {
    setScanning(false);
    setError(message);
  };

  if (confirm) {
    const host = hostOf(confirm.server);

    return (
      <Screen
        title={confirm.kind === "switch" ? "Switch servers?" : "Sign in to this server?"}
        description={
          confirm.kind === "switch"
            ? `This code is for ${host}. Switching signs this app out of ${saved ? hostOf(saved) : "its current server"}.`
            : `The code is for ${host}. Only continue if that is your Metis server.`
        }
        server={confirm.server}
      >
        <ScreenError message={error} />
        <Button
          size="lg"
          className="mt-1 w-full"
          disabled={busy}
          onClick={() => {
            const request = { ...confirm.request, confirmedServer: confirm.server };
            setConfirm(null);
            void submit(request);
          }}
        >
          {busy ? "Signing in…" : "Continue"}
        </Button>
        <Button
          variant="outline"
          size="lg"
          className="w-full"
          disabled={busy}
          onClick={() => setConfirm(null)}
        >
          Cancel
        </Button>
      </Screen>
    );
  }

  return (
    <Screen
      title="Sign in with another device"
      description="On a device where you're signed in, open Account from your account menu and choose Add device"
      server={saved}
    >
      {scanning ? (
        <>
          <Scanner onScan={onScan} onError={onScanError} />
          <Button variant="outline" size="lg" className="w-full" onClick={() => setScanning(false)}>
            Type the code instead
          </Button>
        </>
      ) : (
        <form className="flex flex-col gap-3" onSubmit={submitCode}>
          {saved ? null : (
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="server" className={LABEL}>
                Server address
              </Label>
              <Input
                id="server"
                type="text"
                inputMode="url"
                placeholder="mail.example.com"
                autoComplete="url"
                autoCapitalize="off"
                spellCheck={false}
                disabled={busy}
                value={address}
                onChange={(event) => setAddress(event.target.value)}
              />
            </div>
          )}
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="code" className={LABEL}>
              Device code
            </Label>
            <Input
              id="code"
              type="text"
              placeholder="XXXXX-XXXXX"
              autoComplete="off"
              autoCapitalize="characters"
              spellCheck={false}
              required
              autoFocus
              disabled={busy}
              className="font-mono uppercase slashed-zero"
              value={code}
              onChange={(event) => setCode(event.target.value)}
            />
          </div>
          <ScreenError message={error} />
          <Button type="submit" size="lg" className="mt-1 w-full" disabled={busy}>
            {busy ? "Signing in…" : "Sign in"}
          </Button>
          {hasCamera ? (
            <Button
              type="button"
              variant="outline"
              size="lg"
              className="w-full"
              disabled={busy}
              onClick={() => {
                setError(null);
                setScanning(true);
              }}
            >
              Scan a QR code
            </Button>
          ) : null}
        </form>
      )}
      <Button
        variant="link"
        size="xs"
        className="px-0 text-muted-foreground"
        onClick={() => void window.metis.reopen()}
      >
        Back
      </Button>
      <ScreenLinks />
    </Screen>
  );
}

mount(<Pair />);
