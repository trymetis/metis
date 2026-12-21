import { compileLinkRules, type LinkRules } from "@/links/clean";
import type { ClearUrlsProvider } from "@/links/types";

import { compileTrackers, type TrackerRules } from "./detect";
import type { TrackerVendor } from "./types";

export interface PrivacyRules {
  trackers: TrackerRules;
  links: LinkRules;
}

export function compilePrivacyRules(
  vendors: readonly TrackerVendor[],
  providers: readonly ClearUrlsProvider[],
): PrivacyRules {
  return { trackers: compileTrackers(vendors), links: compileLinkRules(providers) };
}
