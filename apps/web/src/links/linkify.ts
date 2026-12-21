export interface LinkSegment {
  kind: "text" | "url";
  text: string;
  start: number;
}

const CANDIDATE = /\bhttps?:\/\/[^\s<>"]+/gi;
const TRAILING = /[.,;:!?'"*_~]+$/;

function isHttpUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
}

function trimUrl(candidate: string): string {
  let url = candidate;
  for (;;) {
    const stripped = url.replace(TRAILING, "");
    if (stripped.endsWith(")")) {
      const opens = stripped.split("(").length - 1;
      const closes = stripped.split(")").length - 1;
      if (closes > opens) {
        url = stripped.slice(0, -1);
        continue;
      }
    }
    return stripped;
  }
}

export function linkify(text: string): LinkSegment[] {
  const segments: LinkSegment[] = [];
  let last = 0;
  for (const match of text.matchAll(CANDIDATE)) {
    const url = trimUrl(match[0]);
    if (!isHttpUrl(url)) continue;
    const start = match.index;
    if (start > last) segments.push({ kind: "text", text: text.slice(last, start), start: last });
    segments.push({ kind: "url", text: url, start });
    last = start + url.length;
  }
  if (last < text.length) segments.push({ kind: "text", text: text.slice(last), start: last });
  return segments;
}

export function soleUrl(text: string): string | null {
  const trimmed = text.trim();
  const segments = linkify(trimmed);
  return segments.length === 1 && segments[0]?.kind === "url" ? segments[0].text : null;
}
