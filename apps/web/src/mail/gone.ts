import { ItemsGoneError } from "@/lib/errors/items-gone";

export class MessageGoneError extends Error {
  readonly status = 404;

  constructor() {
    super("Message not found");
    this.name = "MessageGoneError";
  }
}

function goneText(missing: number, total: number, done: string): string {
  const rest = total - missing;
  if (rest === 0) {
    return total === 1
      ? "That message is no longer there."
      : `None of the ${total} messages are there any more.`;
  }
  const lead = `${missing} of ${total} messages ${missing === 1 ? "was" : "were"} no longer there.`;
  return `${lead} The other ${rest === 1 ? "one was" : `${rest} were`} ${done}.`;
}

export function messagesGone(
  missing: number,
  total: number,
  done: string,
  moved: Map<string, string> = new Map(),
): ItemsGoneError {
  return new ItemsGoneError(goneText(missing, total, done), { missing, total, done }, moved);
}
