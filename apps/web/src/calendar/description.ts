import { Parser } from "htmlparser2";

const BLOCK_TAGS = new Set([
  "blockquote",
  "div",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "li",
  "ol",
  "p",
  "pre",
  "table",
  "tr",
  "ul",
]);
const HIDDEN_TAGS = new Set(["head", "script", "style", "title"]);
const HTML_HINT = /<\/?(?:a|b|br|div|em|html|i|li|ol|p|span|strong|u|ul)\b[^>]*>/i;

export function htmlToPlainText(html: string): string {
  let out = "";
  let hidden = 0;
  const anchors: { href: string; start: number }[] = [];
  const lists: { ordered: boolean; count: number }[] = [];
  const endLine = () => {
    if (out && !out.endsWith("\n")) out += "\n";
  };
  const parser = new Parser(
    {
      onopentag(name, attrs) {
        if (HIDDEN_TAGS.has(name)) hidden++;
        else if (name === "br") out += "\n";
        else if (name === "li") {
          endLine();
          const list = lists.at(-1);
          if (list?.ordered) {
            list.count += 1;
            out += `${list.count}. `;
          } else out += "• ";
        } else if (BLOCK_TAGS.has(name)) {
          endLine();
          if (name === "ol" || name === "ul") lists.push({ ordered: name === "ol", count: 0 });
        } else if ((name === "td" || name === "th") && out && !/\s$/.test(out)) out += " ";
        else if (name === "a") anchors.push({ href: attrs.href ?? "", start: out.length });
      },
      ontext(text) {
        if (hidden === 0) out += text.replace(/\s+/g, " ");
      },
      onclosetag(name) {
        if (HIDDEN_TAGS.has(name)) hidden = Math.max(0, hidden - 1);
        else if (BLOCK_TAGS.has(name)) {
          endLine();
          if (name === "ol" || name === "ul") lists.pop();
        } else if (name === "a") {
          const anchor = anchors.pop();
          if (!anchor || !/^https?:\/\//i.test(anchor.href)) return;
          const label = out.slice(anchor.start);
          if (!label.includes(anchor.href)) out += ` (${anchor.href})`;
        }
      },
    },
    { decodeEntities: true },
  );
  parser.write(html);
  parser.end();
  return out
    .replaceAll("\u00a0", " ")
    .split("\n")
    .map((line) => line.replace(/[ \t]+/g, " ").trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function eventDescription(raw: string | null | undefined): string | undefined {
  if (!raw) return undefined;
  const text = HTML_HINT.test(raw) ? htmlToPlainText(raw) : raw;
  return text || undefined;
}
