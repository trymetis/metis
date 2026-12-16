import "server-only";
import { timestampFromDate } from "@bufbuild/protobuf/wkt";
import { Code, ConnectError, type ConnectRouter } from "@connectrpc/connect";
import { AdminService } from "@metis/proto/admin/v1";
import type { z } from "zod";

import { handOverAccount, type ProvisionRefusal, provisionAccount } from "@/auth/provision";
import { handOverAccountInputSchema, provisionAccountInputSchema } from "@/server/schema";

export const ADMIN_PROTOCOL = 1;

const REFUSAL_CODES: Record<ProvisionRefusal["reason"], Code> = {
  exists: Code.AlreadyExists,
  owner: Code.PermissionDenied,
  not_found: Code.NotFound,
  credentials: Code.Unauthenticated,
  no_password: Code.FailedPrecondition,
};

function parsed<T extends z.ZodType>(schema: T, input: unknown): z.infer<T> {
  const result = schema.safeParse(input);
  if (!result.success) {
    throw new ConnectError(
      result.error.issues.map((issue) => issue.message).join("; "),
      Code.InvalidArgument,
    );
  }
  return result.data;
}

function refused(refusal: ProvisionRefusal): never {
  throw new ConnectError(refusal.error, REFUSAL_CODES[refusal.reason]);
}

export function adminRoutes(router: ConnectRouter): void {
  router.service(AdminService, {
    getInfo() {
      return { protocol: ADMIN_PROTOCOL };
    },
    async createUser(request) {
      const created = await provisionAccount(
        parsed(provisionAccountInputSchema, {
          email: request.email,
          name: request.name,
          password: request.password,
        }),
      );
      if ("error" in created) refused(created);
      return created;
    },
    async handOverUser(request) {
      const handed = await handOverAccount(
        parsed(handOverAccountInputSchema, {
          email: request.email,
          password: request.password,
          code: request.code,
        }),
      );
      if ("error" in handed) refused(handed);
      return {
        emailed: handed.emailed,
        link: handed.link ?? "",
        linkExpiresAt: timestampFromDate(handed.expiresAt),
      };
    },
  });
}
