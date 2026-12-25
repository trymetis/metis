"use client";

import { code as highlighter, type HighlightResult } from "@streamdown/code";
import { useEffect, useState } from "react";

import { CopyButton } from "@/components/copy-button";

const HIGHLIGHT_MAX = 40_000;

function pretty(value: unknown): string {
  return typeof value === "string" ? value : (JSON.stringify(value, null, 2) ?? "");
}

function onOneLine(value: unknown): string {
  return pretty(value).replace(/\n\s*/g, " ");
}

function highlight(json: string, onReady?: (result: HighlightResult) => void) {
  if (json.length > HIGHLIGHT_MAX) return undefined;
  const themes = highlighter.getThemes();
  return highlighter.highlight({ code: json, language: "json", themes }, onReady)?.tokens;
}

function JsonCode({ json }: { json: string }) {
  const [lines, setLines] = useState(() => highlight(json));
  useEffect(() => {
    let isCurrent = true;
    highlight(json, (result) => {
      if (isCurrent) setLines(result.tokens);
    });
    return () => {
      isCurrent = false;
    };
  }, [json]);
  if (!lines) return json;
  return lines.map((line, index) => (
    <span key={line[0]?.offset ?? -1}>
      {index > 0 && "\n"}
      {line.map((token) => (
        <span className="dark:text-(--shiki-dark)!" key={token.offset} style={token.htmlStyle}>
          {token.content}
        </span>
      ))}
    </span>
  ));
}

export function ToolCallDetail({
  name,
  input,
  output,
}: {
  name: string;
  input: unknown;
  output: unknown;
}) {
  const args = onOneLine(input ?? {});
  const result = output === undefined ? "" : pretty(output);
  return (
    <div className="font-mono text-xs leading-relaxed select-text">
      <div className="flex items-start gap-2 bg-hover py-1 pr-1 pl-2.5">
        <pre className="max-h-40 min-w-0 flex-1 overflow-auto py-1 wrap-anywhere whitespace-pre-wrap text-foreground">
          {name} <JsonCode json={args} key={args} />
        </pre>
        <CopyButton
          className="size-6 shrink-0"
          label="Copy call and result"
          value={result ? `${name} ${args}\n\n${result}` : `${name} ${args}`}
        />
      </div>
      {result && (
        <pre className="max-h-72 overflow-auto border-t px-2.5 py-2 wrap-anywhere whitespace-pre-wrap text-muted-foreground">
          <JsonCode json={result} key={result} />
        </pre>
      )}
    </div>
  );
}
