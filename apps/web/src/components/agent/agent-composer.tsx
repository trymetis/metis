"use client";

import { X } from "lucide-react";
import { type FormEvent, type ReactNode, useMemo, useRef, useState } from "react";

import {
  PromptInput,
  PromptInputBody,
  PromptInputFooter,
  PromptInputSubmit,
} from "@/components/ai-elements/prompt-input";

import { ApprovalContext } from "./approval-card";
import { AgentInterrupt, AgentInterrupts, useAgentChatContext } from "./chat-ui";
import { typedText } from "./composer-keys";

export function AgentComposer({
  onSend,
  footer,
  children,
}: {
  onSend: (text: string) => void;
  footer: ReactNode;
  children: ReactNode;
}) {
  const { approval, status, stop, answerApproval } = useAgentChatContext();
  const [hasText, setHasText] = useState(false);
  const composerRef = useRef<HTMLDivElement>(null);

  const approvalScope = useMemo(
    () =>
      approval && {
        pending: approval,
        onAnswer: answerApproval,
        composerHasText: hasText,
        composerRef,
      },
    [approval, answerApproval, hasText],
  );

  const declineLabel = approval && hasText ? "Decline with reason" : null;

  function submit(text: string) {
    if (approval) answerApproval(false, text);
    else onSend(text);
  }

  return (
    <div ref={composerRef}>
      {approval && (
        <ApprovalContext.Provider value={approvalScope}>
          <AgentInterrupts>
            {(interrupts) =>
              interrupts
                .filter((interrupt) => interrupt.id === approval.id)
                .map((interrupt) => <AgentInterrupt interrupt={interrupt} key={interrupt.id} />)
            }
          </AgentInterrupts>
        </ApprovalContext.Provider>
      )}
      <PromptInput
        onInput={(event: FormEvent<HTMLFormElement>) =>
          setHasText(typedText(event.target).trim().length > 0)
        }
        onSubmit={(message) => {
          const text = message.text.trim();
          if (!text) return;
          setHasText(false);
          submit(text);
        }}
      >
        <PromptInputBody>{children}</PromptInputBody>
        <PromptInputFooter>
          {footer}
          {declineLabel ? (
            <PromptInputSubmit
              aria-label={declineLabel}
              onStop={stop}
              size="sm"
              status={status}
              variant="destructive"
            >
              <X />
              {declineLabel}
            </PromptInputSubmit>
          ) : (
            <PromptInputSubmit onStop={stop} status={status} />
          )}
        </PromptInputFooter>
      </PromptInput>
    </div>
  );
}
