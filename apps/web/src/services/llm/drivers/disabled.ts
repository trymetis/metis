import "server-only";
import type { AnyTextAdapter, DefaultMessageMetadataByModality } from "@tanstack/ai";
import { BaseTextAdapter } from "@tanstack/ai/adapters";

import type { LlmDriver } from "../types";

function unreachable(): never {
  throw new Error(
    "AI is disabled (METIS_LLM_DRIVER=disabled) — this call should have been gated before reaching the model",
  );
}

class DisabledTextAdapter extends BaseTextAdapter<
  string,
  Record<string, unknown>,
  readonly ["text", "image"],
  DefaultMessageMetadataByModality
> {
  readonly name = "disabled";
  override chatStream(): never {
    return unreachable();
  }
  override structuredOutput(): never {
    return unreachable();
  }
}

function disabledModel(model: string): AnyTextAdapter {
  return new DisabledTextAdapter({}, model);
}

export function createDisabledDriver(): LlmDriver {
  return {
    chat: disabledModel("disabled-chat"),
    smartReply: disabledModel("disabled-smart-reply"),
    classifier: disabledModel("disabled-classifier"),
    summary: disabledModel("disabled-summary"),
    outputLimit: () => ({}),
  };
}
