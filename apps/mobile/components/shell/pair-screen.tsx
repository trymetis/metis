import { PAIR_PAYLOAD_SCHEME, type PairRequest } from "@metis/shell-core/pair";
import { Camera, CameraView } from "expo-camera";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { BackHandler, Platform, View } from "react-native";

import { Screen, ScreenError, ScreenLinks, ScreenNote } from "@/components/screen";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Text } from "@/components/ui/text";
import { pairDevice, route, useShell } from "@/lib/shell";

const LABEL = "text-xs font-medium tracking-[1.5px] text-muted-foreground uppercase";
const NOT_A_CODE = "That QR code isn't a Metis device code.";
const NO_CAMERA = "The camera isn't available. Type the code instead.";

type Confirm = { kind: "server" | "switch"; server: string; request: PairRequest };

function hostOf(server: string): string {
  try {
    return new URL(server).host;
  } catch {
    return server;
  }
}

function canScan(): boolean {
  if (CameraView.isModernBarcodeScannerAvailable) return true;
  return Platform.OS === "ios";
}

function CameraScanner({
  onScan,
  onCancel,
}: {
  onScan: (text: string) => void;
  onCancel: () => void;
}) {
  const [note, setNote] = useState<string | null>(null);
  const done = useRef(false);

  return (
    <View className="gap-3">
      <View className="aspect-square w-full overflow-hidden rounded-lg border border-border bg-black">
        <CameraView
          style={{ flex: 1 }}
          facing="back"
          barcodeScannerSettings={{ barcodeTypes: ["qr"] }}
          onBarcodeScanned={({ data }) => {
            if (done.current) return;

            if (!data.startsWith(PAIR_PAYLOAD_SCHEME)) {
              setNote(NOT_A_CODE);
              return;
            }

            done.current = true;
            onScan(data);
          }}
        />
      </View>
      <ScreenNote message={note ?? "Point the camera at the QR code on your other device."} />
      <Button variant="outline" size="lg" className="w-full" onPress={onCancel}>
        <Text>Type the code instead</Text>
      </Button>
    </View>
  );
}

export function PairScreen() {
  const saved = useShell((state) => state.server);

  const [cameraOpen, setCameraOpen] = useState(false);
  const [address, setAddress] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<Confirm | null>(null);

  useEffect(() => {
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
      void route();
      return true;
    });

    return () => subscription.remove();
  }, []);

  async function submit(request: PairRequest) {
    setError(null);
    setBusy(true);
    const result = await pairDevice(request);
    setBusy(false);

    if (result.ok) return;

    if ("confirm" in result) {
      setConfirm({ kind: result.confirm, server: result.server, request });
      return;
    }

    setError(result.error);
  }

  const scanned = useEffectEvent((data: string) => {
    if (!data.startsWith(PAIR_PAYLOAD_SCHEME)) {
      setError(NOT_A_CODE);
      return;
    }

    if (Platform.OS === "ios") void CameraView.dismissScanner();
    void submit({ text: data });
  });

  useEffect(() => {
    const subscription = CameraView.onModernBarcodeScanned((event) => scanned(event.data));

    return () => subscription.remove();
  }, []);

  async function scan() {
    setError(null);

    if (Platform.OS === "ios") {
      const permission = await Camera.requestCameraPermissionsAsync();
      if (!permission.granted) {
        setError(NO_CAMERA);
        return;
      }
    }

    if (!CameraView.isModernBarcodeScannerAvailable) {
      setCameraOpen(true);
      return;
    }

    try {
      await CameraView.launchScanner({ barcodeTypes: ["qr"] });
    } catch {
      setError(NO_CAMERA);
    }
  }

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
          onPress={() => {
            const request = { ...confirm.request, confirmedServer: confirm.server };
            setConfirm(null);
            void submit(request);
          }}
        >
          <Text>{busy ? "Signing in…" : "Continue"}</Text>
        </Button>
        <Button
          variant="outline"
          size="lg"
          className="w-full"
          disabled={busy}
          onPress={() => setConfirm(null)}
        >
          <Text>Cancel</Text>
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
      {cameraOpen ? (
        <CameraScanner
          onScan={(text) => {
            setCameraOpen(false);
            void submit({ text });
          }}
          onCancel={() => setCameraOpen(false)}
        />
      ) : (
        <>
          {canScan() ? (
            <Button size="lg" className="w-full" disabled={busy} onPress={() => void scan()}>
              <Text>Scan a QR code</Text>
            </Button>
          ) : null}
          {saved ? null : (
            <View className="gap-1.5">
              <Label nativeID="pair-server-label" className={LABEL}>
                Server address
              </Label>
              <Input
                aria-labelledby="pair-server-label"
                placeholder="mail.example.com"
                keyboardType="url"
                autoCapitalize="none"
                autoCorrect={false}
                autoComplete="url"
                textContentType="URL"
                editable={!busy}
                value={address}
                onChangeText={setAddress}
              />
            </View>
          )}
          <View className="gap-1.5">
            <Label nativeID="pair-code-label" className={LABEL}>
              Device code
            </Label>
            <Input
              aria-labelledby="pair-code-label"
              placeholder="XXXXX-XXXXX"
              autoCapitalize="characters"
              autoCorrect={false}
              autoComplete="off"
              spellCheck={false}
              returnKeyType="go"
              className="font-mono"
              editable={!busy}
              value={code}
              onChangeText={setCode}
              onSubmitEditing={() =>
                void submit({ text: code, ...(saved ? {} : { server: address }) })
              }
            />
          </View>
          <ScreenError message={error} />
          <Button
            variant={canScan() ? "outline" : "default"}
            size="lg"
            className="mt-1 w-full"
            disabled={busy || code.trim() === ""}
            onPress={() => void submit({ text: code, ...(saved ? {} : { server: address }) })}
          >
            <Text>{busy ? "Signing in…" : "Sign in with code"}</Text>
          </Button>
        </>
      )}
      <Button variant="link" size="sm" className="px-0" onPress={() => void route()}>
        <Text className="text-xs text-muted-foreground">Back</Text>
      </Button>
      <ScreenLinks />
    </Screen>
  );
}
