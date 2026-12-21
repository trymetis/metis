export interface TrackerVendor {
  vendor: string;
  patterns: readonly string[];
}

export type TrackerKind = "pixel" | "image" | "css";

export interface TrackerHit {
  vendor: string | null;
  kind: TrackerKind;
}

export type RemoteImages = "block" | "load" | "proxy";
