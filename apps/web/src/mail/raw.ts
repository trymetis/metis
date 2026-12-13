import "server-only";
import { decodeBody } from "./charset";

export function rawText(raw: Buffer): string {
  return decodeBody(raw, undefined);
}
