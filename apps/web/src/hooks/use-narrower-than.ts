"use client";

import { useCallback, useState } from "react";

export function useNarrowerThan(px: number) {
  const [narrow, setNarrow] = useState(false);
  const ref = useCallback(
    (element: HTMLElement | null) => {
      if (!element) return;
      const observer = new ResizeObserver(([entry]) => {
        if (entry) setNarrow(entry.contentRect.width < px);
      });
      observer.observe(element);
      return () => observer.disconnect();
    },
    [px],
  );
  return { ref, narrow };
}
