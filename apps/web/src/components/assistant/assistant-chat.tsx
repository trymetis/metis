"use client";

import type { UIMessage } from "@tanstack/ai-react";
import { Sparkles } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useEffectEvent, useState } from "react";

import { WORKSPACE_REFERENCE_TYPES } from "@/ai/references";
import { workspaceTurn } from "@/ai/turn";
import { AgentComposer } from "@/components/agent/agent-composer";
import { AgentChatProvider, AgentMessages } from "@/components/agent/chat-ui";
import { ReferenceComposer } from "@/components/agent/references/reference-composer";
import { AgentReferenceProvider } from "@/components/agent/references/reference-provider";
import { AgentTurnNotice } from "@/components/agent/turn-notice";
import { useAgentChat, type WaitingAnswers } from "@/components/agent/use-agent-chat";
import {
  Conversation,
  ConversationContent,
  ConversationScrollButton,
} from "@/components/ai-elements/conversation";
import { Suggestion } from "@/components/ai-elements/suggestion";
import { DrivePreview } from "@/components/drive-preview/drive-preview";
import { downloadDriveFile } from "@/components/drive-preview/use-drive-preview";
import { MemberPreview } from "@/components/members/member-preview";
import { useWorkspaceSlug } from "@/hooks/use-workspace-path";
import { orpc, rpc } from "@/lib/orpc";
import { refreshQuery } from "@/lib/query-client";
import { assistantPath } from "@/workspace/path";

import { setPendingMessage, takePendingDraft, takePendingMessage } from "./pending";
import { useReferencePreview } from "./use-reference-preview";

const SUGGESTIONS = [
  "What needs my attention across all my mailboxes?",
  "Search every mailbox for unpaid invoices",
  "Summarize this week's unread mail per mailbox",
  "What's on my calendar this week?",
  "Find the latest contract in my drives",
];

export function AssistantChat({
  threadId,
  initialMessages,
  waiting = null,
  isAnswering = false,
}: {
  threadId: string | null;
  initialMessages?: UIMessage[];
  waiting?: WaitingAnswers | null;
  isAnswering?: boolean;
}) {
  const router = useRouter();
  const workspaceSlug = useWorkspaceSlug();
  const { preview, open: openReference, close: closePreview } = useReferencePreview(workspaceSlug);

  const [newThreadId] = useState(() => crypto.randomUUID());
  const agent = useAgentChat({
    api: "/api/ai/chat/workspace",
    body: { workspaceSlug },
    threadId: threadId ?? newThreadId,
    logTag: "[assistant]",
    initialMessages,
    waiting,
    isAnsweringElsewhere: isAnswering,
    loadSaved: threadId
      ? () => orpc.assistant.threadMessages({ workspaceSlug, threadId })
      : undefined,
    onFinish: () =>
      void refreshQuery(rpc.assistant.listThreads.queryKey({ input: { workspaceSlug } })),
  });
  const { messages, send } = agent;

  const [draftReferences] = useState(() =>
    threadId ? undefined : (takePendingDraft() ?? undefined),
  );

  const sendHeld = useEffectEvent(send);
  useEffect(() => {
    if (!threadId) return;
    const timer = setTimeout(() => {
      const held = takePendingMessage(threadId);
      if (held) void sendHeld(held.text, held.turn);
    }, 0);
    return () => clearTimeout(timer);
  }, [threadId]);

  async function sendText(text: string) {
    const turn = workspaceTurn();
    if (threadId) {
      await send(text, turn);
      return;
    }
    try {
      const created = await orpc.assistant.createThread({
        workspaceSlug,
        title: text,
      });
      setPendingMessage(created.id, text, turn);
      router.push(assistantPath(workspaceSlug, created.id));
    } catch (err) {
      console.error("[assistant] failed to create thread:", err);
      await send(text, turn);
    }
  }

  return (
    <AgentChatProvider agent={agent}>
      <AgentReferenceProvider
        onOpen={openReference}
        types={WORKSPACE_REFERENCE_TYPES}
        workspaceSlug={workspaceSlug}
      >
        <div className="flex h-full min-h-0">
          <div className="flex h-full min-w-0 flex-1 flex-col">
            <Conversation className="flex-1">
              <ConversationContent className="mx-auto w-full max-w-3xl gap-6">
                {messages.length === 0 ? (
                  <div className="flex flex-col items-center gap-5 py-16 text-center">
                    <div className="flex size-14 items-center justify-center rounded-2xl bg-brand-soft">
                      <Sparkles className="size-7 text-brand-text" />
                    </div>
                    <div className="space-y-1.5">
                      <h2 className="text-foreground text-xl">Ask across your whole workspace</h2>
                      <p className="mx-auto max-w-md text-muted-foreground text-sm">
                        Read, search, summarize and act across every connected mailbox, calendar,
                        drive and address book in your workspace. Sends, deletes and other changes
                        pause for your approval.
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center justify-center gap-2">
                      {SUGGESTIONS.map((s) => (
                        <Suggestion key={s} onClick={sendText} suggestion={s} />
                      ))}
                    </div>
                  </div>
                ) : (
                  <AgentMessages />
                )}

                <AgentTurnNotice onRetry={() => void agent.retry(workspaceTurn())} />
              </ConversationContent>
              <ConversationScrollButton />
            </Conversation>

            <div className="border-border-soft border-t px-6 py-4">
              <div className="mx-auto w-full max-w-3xl">
                <AgentComposer
                  onSend={(text) => void sendText(text)}
                  footer={
                    <span className="text-[11px] text-faint">
                      Sensitive actions ask for approval
                    </span>
                  }
                >
                  <ReferenceComposer
                    label="Ask across your workspace"
                    placeholder="Ask across your workspace…  @ to reference"
                    initialReferences={draftReferences}
                  />
                </AgentComposer>
              </div>
            </div>
          </div>
          {preview?.kind === "member" && (
            <MemberPreview
              key={preview.userId}
              workspaceSlug={workspaceSlug}
              userId={preview.userId}
              label={preview.label}
              onClose={closePreview}
            />
          )}
          {preview?.kind === "file" && (
            <DrivePreview
              key={`${preview.entry.driveId}:${preview.entry.id}`}
              entry={preview.entry}
              workspaceSlug={workspaceSlug}
              driveSlug={preview.driveSlug}
              providerLabel={preview.providerLabel}
              onClose={closePreview}
              onDownload={(entry) => downloadDriveFile(workspaceSlug, preview.driveSlug, entry.id)}
            />
          )}
        </div>
      </AgentReferenceProvider>
    </AgentChatProvider>
  );
}
