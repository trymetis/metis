import "server-only";
import { ORPCError } from "@orpc/server";

import type { WorkspaceUserSession } from "@/auth/session";
import {
  searchEvents,
  searchFiles,
  searchLocal,
  searchMail,
  suggestSearchValues,
} from "@/ops/search";
import type { ParserAst } from "@/search/ast";
import { isValidTimeZone } from "@/search/dates";
import { REMOTE_KINDS, type SearchKind } from "@/search/fields";
import { pruneFor, serverKinds } from "@/search/kinds";
import { isEmptySearch, parseSearch, type SearchDiagnostic } from "@/search/query";
import { createSavedSearch, deleteSavedSearch, listSavedSearches } from "@/search/saved";
import { enforceRateLimit } from "@/services/rate-limit";
import { RATE_LIMITS } from "@/services/rate-limits";

import { workspaceSession } from "../middlewares/workspace-session";
import {
  createSavedSearchInputSchema,
  createSavedSearchOutputSchema,
  deleteSavedSearchInputSchema,
  listSavedSearchesOutputSchema,
  okSchema,
  searchEventsOutputSchema,
  searchFilesOutputSchema,
  searchInputSchema,
  searchLocalOutputSchema,
  searchMailOutputSchema,
  searchSuggestInputSchema,
  searchSuggestOutputSchema,
  workspaceScopeSchema,
} from "../schema";

const SUGGEST_LIMIT = 8;

interface Prepared {
  ast: ParserAst | null;
  diagnostics: SearchDiagnostic[];
  timeZone: string;
}

async function prepare(
  appUser: WorkspaceUserSession,
  input: { q: string; timeZone?: string },
): Promise<Prepared> {
  await enforceRateLimit(appUser.userId, RATE_LIMITS.search, "searches");
  const timeZone = input.timeZone && isValidTimeZone(input.timeZone) ? input.timeZone : "UTC";
  const parsed = parseSearch(input.q.trim(), timeZone);
  if (!parsed.ok) {
    return { ast: null, diagnostics: parsed.diagnostics, timeZone };
  }
  if (parsed.diagnostics.length > 0 || isEmptySearch(parsed.ast)) {
    return { ast: null, diagnostics: parsed.diagnostics, timeZone };
  }
  return { ast: parsed.ast, diagnostics: [], timeZone };
}

function pruned(ast: ParserAst | null, kind: SearchKind) {
  return ast ? pruneFor(ast, kind) : false;
}

export const searchRouter = {
  mail: workspaceSession(searchInputSchema)
    .output(searchMailOutputSchema)
    .handler(async ({ input, context }) => {
      const { appUser } = context;
      const { ast, diagnostics, timeZone } = await prepare(appUser, input);
      const query = pruned(ast, "mail");
      if (query === false) return { emails: [], diagnostics };
      const result = await searchMail(appUser, query, {
        cursor: input.cursor,
        timeZone,
      });
      return { ...result, diagnostics };
    }),

  events: workspaceSession(searchInputSchema)
    .output(searchEventsOutputSchema)
    .handler(async ({ input, context }) => {
      const { appUser } = context;
      const { ast, diagnostics, timeZone } = await prepare(appUser, input);
      const query = pruned(ast, "event");
      if (query === false) return { events: [], diagnostics };
      return { ...(await searchEvents(appUser, query, { timeZone })), diagnostics };
    }),

  files: workspaceSession(searchInputSchema)
    .output(searchFilesOutputSchema)
    .handler(async ({ input, context }) => {
      const { appUser } = context;
      const { ast, diagnostics, timeZone } = await prepare(appUser, input);
      const query = pruned(ast, "file");
      if (query === false) return { entries: [], cursor: null, diagnostics };
      const result = await searchFiles(appUser, query, {
        cursor: input.cursor,
        timeZone,
      });
      return { ...result, diagnostics };
    }),

  local: workspaceSession(searchInputSchema)
    .output(searchLocalOutputSchema)
    .handler(async ({ input, context }) => {
      const { appUser } = context;
      const { ast, diagnostics, timeZone } = await prepare(appUser, input);
      if (!ast) return { hits: [], errors: [], diagnostics };
      const remote: readonly SearchKind[] = REMOTE_KINDS;
      const kinds = serverKinds(ast).filter((k) => !remote.includes(k));
      const { hits, errors } = await searchLocal(appUser, ast, timeZone, kinds);
      return { hits, errors, diagnostics };
    }),

  suggest: workspaceSession(searchSuggestInputSchema)
    .output(searchSuggestOutputSchema)
    .handler(async ({ input, context }) => {
      const { appUser } = context;
      await enforceRateLimit(appUser.userId, RATE_LIMITS.searchSuggest, "suggestions");
      const values = await suggestSearchValues(appUser, input.key.toLowerCase(), input.prefix);
      return { values: values.slice(0, SUGGEST_LIMIT) };
    }),

  saved: {
    list: workspaceSession(workspaceScopeSchema)
      .output(listSavedSearchesOutputSchema)
      .handler(async ({ context }) => ({
        searches: await listSavedSearches(context.appUser),
      })),

    create: workspaceSession(createSavedSearchInputSchema)
      .output(createSavedSearchOutputSchema)
      .handler(async ({ input, context }) => {
        const created = await createSavedSearch(context.appUser, {
          name: input.name,
          query: input.query,
        });
        if (created === "full") {
          throw new ORPCError("CONFLICT", {
            message: "You have saved as many searches as this workspace allows",
          });
        }
        return { search: created };
      }),

    delete: workspaceSession(deleteSavedSearchInputSchema)
      .output(okSchema)
      .handler(async ({ input, context }) => {
        const removed = await deleteSavedSearch(context.appUser, input.id);
        if (!removed) {
          throw new ORPCError("NOT_FOUND", {
            message: "Saved search not found",
          });
        }
        return { ok: true as const };
      }),
  },
};
