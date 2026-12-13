import "server-only";
import { ORPCError } from "@orpc/server";

import { appActor } from "@/audit";
import {
  deleteSignatureFor,
  saveSignatureFor,
  updateMailFooter,
  workspaceSignatures,
} from "@/ops/mail";

import { workspaceSession } from "../middlewares/workspace-session";
import {
  deleteWorkspaceSignatureInputSchema,
  listWorkspaceSignaturesOutputSchema,
  mailFooterSchema,
  saveSignatureOutputSchema,
  saveWorkspaceSignatureInputSchema,
  setMailFooterInputSchema,
  successSchema,
  workspaceScopeSchema,
} from "../schema";

export const workspaceSignaturesRouter = {
  list: workspaceSession(workspaceScopeSchema)
    .output(listWorkspaceSignaturesOutputSchema)
    .handler(async ({ context }) => workspaceSignatures(context.appUser)),

  save: workspaceSession(saveWorkspaceSignatureInputSchema)
    .output(saveSignatureOutputSchema)
    .handler(async ({ input, context }) => {
      const signature = await saveSignatureFor(context.appUser, "workspace", null, input.signature);
      if (signature && "error" in signature) {
        throw new ORPCError("FORBIDDEN", { message: signature.error });
      }
      if (!signature) throw new ORPCError("NOT_FOUND", { message: "That signature is gone" });
      return { signature };
    }),

  delete: workspaceSession(deleteWorkspaceSignatureInputSchema)
    .output(successSchema)
    .handler(async ({ input, context }) => {
      const deleted = await deleteSignatureFor(context.appUser, "workspace", null, input.id);
      if (typeof deleted === "object") throw new ORPCError("FORBIDDEN", { message: deleted.error });
      if (!deleted) throw new ORPCError("NOT_FOUND", { message: "That signature is gone" });
      return { success: true as const };
    }),

  setFooter: workspaceSession(setMailFooterInputSchema)
    .output(mailFooterSchema)
    .handler(async ({ input, context }) => {
      const footer = await updateMailFooter(
        context.appUser,
        { html: input.html, enabled: input.enabled },
        appActor(context.appUser, context.headers),
      );
      if ("error" in footer) throw new ORPCError("FORBIDDEN", { message: footer.error });
      return footer;
    }),
};
