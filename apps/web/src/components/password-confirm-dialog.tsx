"use client";

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@metis/ui/components/alert-dialog";
import { Input } from "@metis/ui/components/input";
import { type ReactNode, useState } from "react";

export function PasswordConfirmDialog({
  open,
  title,
  body,
  confirmLabel = "Confirm",
  onOpenChange,
  onConfirm,
  children,
}: {
  open: boolean;
  title: string;
  body: string;
  confirmLabel?: string;
  onOpenChange: (open: boolean) => void;
  onConfirm: (password: string) => Promise<void>;
  children?: ReactNode;
}) {
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    if (busy || password.length === 0) return;
    setBusy(true);
    setError(null);
    try {
      await onConfirm(password);
      setPassword("");
      onOpenChange(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not confirm");
    } finally {
      setBusy(false);
    }
  }

  return (
    <AlertDialog
      open={open}
      onOpenChange={(next) => {
        if (!next) {
          setPassword("");
          setError(null);
        }
        onOpenChange(next);
      }}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{body}</AlertDialogDescription>
        </AlertDialogHeader>

        <form
          className="flex flex-col gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          {children}
          <Input
            type="password"
            aria-label="Account password"
            placeholder="Account password"
            autoComplete="current-password"
            autoFocus={!children}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            disabled={busy}
            className="text-[13px]"
          />
          <button type="submit" hidden tabIndex={-1} aria-hidden="true" />
        </form>
        {error && <p className="text-center text-[12px] text-destructive-text">{error}</p>}

        <AlertDialogFooter>
          <AlertDialogCancel disabled={busy}>Cancel</AlertDialogCancel>
          <AlertDialogAction disabled={busy || password.length === 0} onClick={() => void submit()}>
            {busy ? "Confirming…" : confirmLabel}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
