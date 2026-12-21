"use client";

import { cn } from "@metis/ui/lib/utils";
import { Fragment, useMemo } from "react";

import { useLinkCleaner } from "@/hooks/use-link-cleaner";
import { linkify } from "@/links/linkify";

export const LINK_CLASS = "text-primary underline-offset-2 hover:underline";

export function LinkedText({
  text,
  className,
  linkClassName,
}: {
  text: string;
  className?: string;
  linkClassName?: string;
}) {
  const { ready, clean } = useLinkCleaner();
  const segments = useMemo(() => linkify(text), [text]);
  return (
    <span className={className}>
      {segments.map((segment) =>
        segment.kind === "url" && ready ? (
          <a
            key={segment.start}
            href={clean(segment.text)}
            target="_blank"
            rel="noopener noreferrer"
            className={cn(LINK_CLASS, "wrap-anywhere", linkClassName)}
          >
            {segment.text}
          </a>
        ) : (
          <Fragment key={segment.start}>{segment.text}</Fragment>
        ),
      )}
    </span>
  );
}
