"use client";

import { Button } from "@metis/ui/components/button";
import { Check, ShieldCheck, X } from "lucide-react";
import { createContext, Fragment, useContext, useEffect, useEffectEvent } from "react";

import { describeFields, toolCopy } from "./agent-tool-call";
import { type ComposerRef, outsideComposer, typedText } from "./composer-keys";
import { namesOf, useResourceNames } from "./resource-names";
import type { PendingApproval } from "./use-agent-chat";

export interface ApprovalContextValue {
  pending: PendingApproval;
  onAnswer: (approved: boolean) => void;
  composerHasText: boolean;
  composerRef: ComposerRef;
}

export const ApprovalContext = createContext<ApprovalContextValue | null>(null);

export function ApprovalSlot({ interrupt }: { interrupt: { id: string } }) {
  const value = useContext(ApprovalContext);
  return value?.pending.id === interrupt.id ? <ApprovalCard {...value} /> : null;
}

function ApprovalCard({ pending, onAnswer, composerHasText, composerRef }: ApprovalContextValue) {
  const names = useResourceNames();

  const onApproveKey = useEffectEvent((event: KeyboardEvent) => {
    if (event.key !== "Enter" || !(event.metaKey || event.ctrlKey) || event.altKey) return;
    if (outsideComposer(event.target, composerRef)) return;
    if (composerHasText) {
      if (!(event.target instanceof Node) || !composerRef.current?.contains(event.target)) return;
      event.preventDefault();
      event.stopPropagation();
      composerRef.current.querySelector("form")?.requestSubmit();
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    onAnswer(true);
  });

  const onDeclineKey = useEffectEvent((event: KeyboardEvent) => {
    if (event.key !== "Escape" || event.defaultPrevented) return;
    if (typedText(event.target).trim()) return;
    if (outsideComposer(event.target, composerRef)) return;
    event.preventDefault();
    onAnswer(false);
  });

  useEffect(() => {
    const approve = (event: KeyboardEvent) => onApproveKey(event);
    const decline = (event: KeyboardEvent) => onDeclineKey(event);
    document.addEventListener("keydown", approve, true);
    document.addEventListener("keydown", decline);
    return () => {
      document.removeEventListener("keydown", approve, true);
      document.removeEventListener("keydown", decline);
    };
  }, []);

  const copy = toolCopy(pending, namesOf(names));
  const title = copy.approval?.title ?? "Approve this before it runs";
  const fields = describeFields(pending.input, names, title);

  return (
    <section
      aria-label="Approval needed"
      className="mx-4 rounded-t-xl border border-b-0 border-input bg-surface px-3 py-2.5"
    >
      <div className="flex items-start gap-2">
        <ShieldCheck className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
        <div className="min-w-0 flex-1">
          <p className="text-[13px] font-medium text-foreground">{title}</p>
          {copy.approval?.details.map((line) => (
            <p className="mt-0.5 text-xs text-muted-foreground" key={line}>
              {line}
            </p>
          ))}
        </div>
        {pending.total > 1 && (
          <span className="shrink-0 text-[11px] text-faint tabular-nums">
            {pending.position} of {pending.total}
          </span>
        )}
      </div>
      {fields.length > 0 && (
        <div className="mt-1.5 max-h-32 overflow-auto pl-6">
          <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-0.5 text-xs">
            {fields.map((field) => (
              <Fragment key={field.label}>
                <dt className="text-faint">{field.label}</dt>
                <dd className="wrap-anywhere text-foreground select-text">{field.value}</dd>
              </Fragment>
            ))}
          </dl>
        </div>
      )}
      <div className="mt-2 flex justify-end gap-1.5">
        <Button
          aria-keyshortcuts="Escape"
          onClick={() => onAnswer(false)}
          size="xs"
          title="Decline (Esc)"
          type="button"
          variant="destructive"
        >
          <X />
          Decline
        </Button>
        <Button
          aria-keyshortcuts="Control+Enter Meta+Enter"
          onClick={() => onAnswer(true)}
          size="xs"
          title="Approve (Ctrl/⌘ Enter)"
          type="button"
        >
          <Check />
          Approve
        </Button>
      </div>
    </section>
  );
}
