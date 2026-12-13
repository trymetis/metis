import "server-only";
import type { MailHandle } from "@/ops/mail";

import { parseCases } from "../fields";
import type { Item } from "../runtime";
import { emit, emitOn, nothing, record, type Runner, text } from "./types";

export interface Engine {
  runner(step: string): Runner | null;
  readMessage(handle: MailHandle, id: string): Promise<unknown>;
}

const ifRunner: Runner = {
  run(_ctx, params, item) {
    return Promise.resolve(
      emitOn(
        params.condition === true ? "yes" : "no",
        item.value,
        params.condition === true ? "yes" : "no",
      ),
    );
  },
};

const switchRunner: Runner = {
  run(ctx, _params, item) {
    for (const c of parseCases(
      ctx.node.params.cases?.kind === "literal" ? ctx.node.params.cases.value : [],
    )) {
      if (ctx.evaluateCel(c.when) === true) {
        return Promise.resolve(emitOn(`case:${c.id}`, item.value, c.name));
      }
    }
    return Promise.resolve(emitOn("else", item.value, "otherwise"));
  },
};

const filterRunner: Runner = {
  run(_ctx, params, item) {
    return Promise.resolve(
      params.condition === true ? emit(item.value, "kept") : nothing("filtered out"),
    );
  },
};

const stopRunner: Runner = {
  run(_ctx, params) {
    return Promise.resolve(nothing(text(params, "reason") || "stopped here"));
  },
};

const addBccRunner: Runner = {
  run(_ctx, params, item: Item) {
    const draftValue = record(item.value);
    const address = text(params, "address").trim();
    const taken = new Set(
      ["to", "cc", "bcc"]
        .flatMap((field) => (Array.isArray(draftValue[field]) ? draftValue[field].map(String) : []))
        .map((a) => a.trim().toLowerCase()),
    );
    if (!address || taken.has(address.toLowerCase())) {
      return Promise.resolve(emit(draftValue, "already a recipient"));
    }
    const bcc = Array.isArray(draftValue.bcc) ? draftValue.bcc.map(String) : [];
    return Promise.resolve(emit({ ...draftValue, bcc: [...bcc, address] }, address));
  },
};

export const POLICY_RUNNERS = {
  "logic.if": ifRunner,
  "logic.switch": switchRunner,
  "logic.filter": filterRunner,
  "logic.stop": stopRunner,
  "mail.addBcc": addBccRunner,
} as const satisfies Record<string, Runner>;

const POLICY_BY_KEY = new Map<string, Runner>(Object.entries(POLICY_RUNNERS));

export const POLICY_ENGINE: Engine = {
  runner: (step) => POLICY_BY_KEY.get(step) ?? null,
  readMessage: () => Promise.reject(new Error("A before-send pass reads no mail")),
};
