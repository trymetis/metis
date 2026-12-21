import { UserFacingError } from "./user-facing";

export class ItemsGoneError extends UserFacingError {
  readonly missing: number;
  readonly total: number;
  readonly done: string;
  readonly moved: Map<string, string>;

  constructor(
    message: string,
    counts: { missing: number; total: number; done: string },
    moved: Map<string, string> = new Map(),
  ) {
    super(message);
    this.name = "ItemsGoneError";
    this.missing = counts.missing;
    this.total = counts.total;
    this.done = counts.done;
    this.moved = moved;
  }
}
