"use client";

import { type Data, useDndContext, useDndMonitor, useDroppable } from "@dnd-kit/core";
import { cn } from "@metis/ui/lib/utils";
import { Bot, type LucideIcon } from "lucide-react";
import { useState } from "react";

import { AGENT_DROP_ID, viewerTimeZone } from "@/ai/turn";
import {
  Conversation,
  ConversationContent,
  ConversationEmptyState,
  ConversationScrollButton,
} from "@/components/ai-elements/conversation";
import { PromptInputTextarea } from "@/components/ai-elements/prompt-input";
import { Suggestion } from "@/components/ai-elements/suggestion";

import { AgentComposer } from "./agent-composer";
import { AgentPanelHeader } from "./agent-panel-header";
import { AgentChatProvider, AgentMessages } from "./chat-ui";
import {
  AttachmentChips,
  AttachmentDropZone,
  AttachmentPicker,
  useAttachmentTray,
} from "./turn-attachments";
import { AgentTurnNotice } from "./turn-notice";
import { useAgentChat } from "./use-agent-chat";
import type { AgentScopeKind } from "./use-scope-name";

const PICKER_LIMIT = 50;

export interface AgentPanelProps<T extends { id: string }> {
  kind: AgentScopeKind;
  slug: string;
  api: string;
  body: Record<string, unknown>;
  logTag: string;
  icon: LucideIcon;
  placeholder: string;
  emptyLabel: (attached: number) => string;
  suggestions: (attached: number) => readonly string[];
  open: T | null;
  candidates: readonly T[];
  describe: (item: T) => { title: string; subtitle: string };
  picker: { title: string; placeholder: string; emptyLabel: string };
  onOpenItem: (item: T) => void;
  fromDrag: (data: Data | undefined) => T | null;
  turn: (items: T[]) => { kind: string } & Record<string, unknown>;
  onTurnFinished: () => void;
  onClose: () => void;
}

export function AgentPanel<T extends { id: string }>({
  kind,
  slug,
  api,
  body,
  logTag,
  icon: Icon,
  placeholder,
  emptyLabel,
  suggestions,
  open,
  candidates,
  describe,
  picker,
  onOpenItem,
  fromDrag,
  turn,
  onTurnFinished,
  onClose,
}: AgentPanelProps<T>) {
  const { entries, add, pin, remove, reset } = useAttachmentTray<T>(open);
  const { isOver, setNodeRef } = useDroppable({ id: AGENT_DROP_ID });
  const { active } = useDndContext();
  const dragActive = active ? fromDrag(active.data.current) !== null : false;

  useDndMonitor({
    onDragEnd({ active: dragged, over }) {
      if (over?.id !== AGENT_DROP_ID) return;
      const item = fromDrag(dragged.data.current);
      if (item) add(item);
    },
  });

  const chips = entries.map((e) => ({ id: e.item.id, origin: e.origin, ...describe(e.item) }));
  const attachable = candidates
    .filter((c) => !entries.some((e) => e.item.id === c.id))
    .slice(0, PICKER_LIMIT)
    .map((c) => ({ id: c.id, ...describe(c) }));

  const [threadId] = useState(() => crypto.randomUUID());
  const agent = useAgentChat({ api, body, threadId, logTag, onFinish: onTurnFinished });
  const { messages } = agent;

  function turnOf(items: T[]) {
    const { kind: turnKind, ...context } = turn(items);
    return {
      kind: turnKind,
      sentAt: new Date().toISOString(),
      timeZone: viewerTimeZone(),
      ...context,
    };
  }

  function sendText(text: string) {
    void agent.send(text, turnOf(entries.map((e) => e.item)));
    reset();
  }

  function clearChat() {
    agent.clear();
    reset();
  }

  function openChip(id: string) {
    const item = entries.find((e) => e.item.id === id)?.item ?? candidates.find((c) => c.id === id);
    if (item) onOpenItem(item);
  }

  function pickAttachment(id: string) {
    const item = candidates.find((c) => c.id === id);
    if (item) add(item);
  }

  return (
    <AgentChatProvider agent={agent}>
      <div
        className={cn(
          "flex h-full w-full flex-col border-border border-l bg-panel",
          isOver && "ring-2 ring-primary ring-inset",
        )}
        ref={setNodeRef}
      >
        <AgentPanelHeader
          kind={kind}
          slug={slug}
          onClear={messages.length > 0 ? clearChat : undefined}
          onClose={onClose}
        />

        <Conversation className="flex-1">
          <ConversationContent className="gap-4">
            {messages.length === 0 ? (
              <ConversationEmptyState>
                <div className="flex flex-col items-center gap-3">
                  <Bot className="size-10 text-faint opacity-40" />
                  <p className="text-muted-foreground text-sm">{emptyLabel(entries.length)}</p>
                  <div className="flex flex-col gap-1.5">
                    {suggestions(entries.length).map((s) => (
                      <Suggestion
                        className="rounded-md"
                        key={s}
                        onClick={sendText}
                        suggestion={s}
                      />
                    ))}
                  </div>
                </div>
              </ConversationEmptyState>
            ) : (
              <AgentMessages />
            )}

            <AgentTurnNotice onRetry={() => void agent.retry(turnOf([]))} />
          </ConversationContent>
          <ConversationScrollButton />
        </Conversation>

        <div className="border-border-soft border-t p-3">
          <AttachmentDropZone
            className="mb-2"
            isOver={isOver}
            label="Drop to attach"
            visible={dragActive}
          />

          <AttachmentChips
            chips={chips}
            className="mb-2"
            icon={Icon}
            onClear={reset}
            onOpen={openChip}
            onPin={pin}
            onRemove={remove}
          />

          <AgentComposer
            onSend={sendText}
            footer={
              <div className="flex items-center gap-1">
                <AttachmentPicker
                  disabled={attachable.length === 0}
                  emptyLabel={picker.emptyLabel}
                  icon={Icon}
                  items={attachable}
                  onPick={pickAttachment}
                  placeholder={picker.placeholder}
                  title={picker.title}
                />
                <span className="text-[11px] text-faint pointer-coarse:hidden">Enter to send</span>
              </div>
            }
          >
            <PromptInputTextarea className="text-sm" placeholder={placeholder} />
          </AgentComposer>
        </div>
      </div>
    </AgentChatProvider>
  );
}
