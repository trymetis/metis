import { AssistantChat } from "@/components/assistant/assistant-chat";
import { orpc } from "@/lib/orpc.server";

export default async function AssistantThreadPage({
  params,
}: PageProps<"/w/[slug]/assistant/[threadId]">) {
  const { slug, threadId } = await params;
  const thread = await orpc.assistant
    .threadMessages({ threadId, workspaceSlug: slug })
    .catch(() => null);

  return (
    <AssistantChat
      initialMessages={thread?.messages}
      isAnswering={thread?.answering}
      key={threadId}
      threadId={threadId}
      waiting={thread?.waiting}
    />
  );
}
