import type { RefObject } from "react";

export type ComposerRef = RefObject<HTMLDivElement | null>;

function isEditable(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLInputElement ||
    target instanceof HTMLTextAreaElement ||
    (target instanceof HTMLElement && target.isContentEditable)
  );
}

export function outsideComposer(target: EventTarget | null, composerRef: ComposerRef): boolean {
  return isEditable(target) && target instanceof Node && !composerRef.current?.contains(target);
}

export function typedText(target: EventTarget | null): string {
  if (target instanceof HTMLTextAreaElement || target instanceof HTMLInputElement) {
    return target.value;
  }
  if (target instanceof HTMLElement && target.isContentEditable) return target.textContent ?? "";
  return "";
}
