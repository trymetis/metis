"use client";

import { Button } from "@metis/ui/components/button";
import { Input } from "@metis/ui/components/input";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@metis/ui/components/select";
import { useState } from "react";
import { toast } from "sonner";

import { PageHeader } from "@/components/page-header";
import { orpc } from "@/lib/orpc";
import type { AiKeyStatus } from "@/server/schema";
import { USER_LLM_PROVIDER_INFO, USER_LLM_PROVIDERS, type UserLlmProvider } from "@/types/user-llm";

const PROVIDER_ITEMS = USER_LLM_PROVIDERS.map((value) => ({
  value,
  label: USER_LLM_PROVIDER_INFO[value].label,
}));

function statusText({ key, required }: AiKeyStatus): string {
  if (key) {
    return `AI runs on your own ${USER_LLM_PROVIDER_INFO[key.provider].label} account with ${key.model}.`;
  }
  return required
    ? "AI is off for you until you add your own key."
    : "AI runs on the key this server provides. Add your own to use your account instead.";
}

export function AiKeySettings({ initial }: { initial: AiKeyStatus }) {
  const [status, setStatus] = useState(initial);
  const [provider, setProvider] = useState<UserLlmProvider>(initial.key?.provider ?? "deepseek");
  const [model, setModel] = useState(initial.key?.model ?? "");
  const [apiKey, setApiKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const info = USER_LLM_PROVIDER_INFO[provider];
  const kept = status.key?.provider === provider ? status.key : null;

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save");
    } finally {
      setBusy(false);
    }
  }

  const save = () =>
    run(async () => {
      setStatus(
        await orpc.user.saveAiKey({
          provider,
          model,
          ...(apiKey.trim() ? { apiKey } : {}),
        }),
      );
      setApiKey("");
      toast.success("AI key saved");
    });

  const remove = () =>
    run(async () => {
      setStatus(await orpc.user.removeAiKey());
      setApiKey("");
      setModel("");
      toast.success("AI key removed");
    });

  return (
    <div>
      <PageHeader
        title="AI key"
        description="Run the assistant, summaries, labels and drafts on your own AI account. Your key is stored encrypted and only your own AI requests use it."
      />

      <section className="mt-8 rounded-xl border border-border bg-surface p-4">
        <p className="text-[13px] text-foreground">{statusText(status)}</p>

        <form
          className="mt-4 flex max-w-md flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <div className="flex flex-col gap-1.5">
            <label className="text-[12px] text-faint" htmlFor="ai-key-provider">
              Provider
            </label>
            <Select
              items={PROVIDER_ITEMS}
              value={provider}
              onValueChange={(next) => {
                if (!next) return;
                setProvider(next);
                setModel(status.key?.provider === next ? status.key.model : "");
                setError(null);
              }}
            >
              <SelectTrigger id="ai-key-provider" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  {PROVIDER_ITEMS.map((item) => (
                    <SelectItem key={item.value} value={item.value}>
                      {item.label}
                    </SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>
          </div>

          <div className="flex flex-col gap-1.5">
            <label className="text-[12px] text-faint" htmlFor="ai-key-model">
              Model
            </label>
            <Input
              id="ai-key-model"
              className="text-[13px]"
              autoComplete="off"
              placeholder={info.modelHint}
              value={model}
              onChange={(event) => setModel(event.target.value)}
            />
            <p className="text-[11px] text-faint">It must support tool calling.</p>
          </div>

          <div className="flex flex-col gap-1.5">
            <label className="text-[12px] text-faint" htmlFor="ai-key-secret">
              API key
            </label>
            <Input
              id="ai-key-secret"
              className="text-[13px]"
              type="password"
              autoComplete="new-password"
              placeholder={
                kept ? `Unchanged${kept.hint ? ` (…${kept.hint})` : ""}` : `Your ${info.label} key`
              }
              value={apiKey}
              onChange={(event) => setApiKey(event.target.value)}
            />
            <a
              className="w-fit text-[11px] text-faint underline underline-offset-4"
              href={info.keysUrl}
              target="_blank"
              rel="noreferrer"
            >
              Get a key from {info.label}
            </a>
          </div>

          {error && <p className="text-[12px] text-destructive-text">{error}</p>}

          <div className="flex items-center gap-2">
            <Button type="submit" disabled={busy || !model.trim() || (!kept && !apiKey.trim())}>
              {busy ? "Checking…" : "Save"}
            </Button>
            {status.key && (
              <Button type="button" variant="ghost" disabled={busy} onClick={remove}>
                Remove key
              </Button>
            )}
          </div>
        </form>
      </section>

      <p className="mt-4 text-[12px] text-faint">
        The parts of a message a feature needs are sent to the provider you choose, and it bills
        your account.
      </p>
    </div>
  );
}
