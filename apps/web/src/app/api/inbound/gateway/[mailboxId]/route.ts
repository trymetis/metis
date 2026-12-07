import { handleGatewayPush } from "@/workflow/inbound/gateway";

export const dynamic = "force-dynamic";

export async function POST(request: Request, context: { params: Promise<{ mailboxId: string }> }) {
  const { mailboxId } = await context.params;
  return handleGatewayPush(request, mailboxId);
}
