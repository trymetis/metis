import { notFound } from "next/navigation";

import { orpc } from "@/lib/orpc.server";
import { aiEnabled } from "@/services/llm";

import { AiKeySettings } from "./_components/ai-key-settings";

export default async function AiKeySettingsPage() {
  if (!aiEnabled()) notFound();

  return <AiKeySettings initial={await orpc.user.aiKey()} />;
}
