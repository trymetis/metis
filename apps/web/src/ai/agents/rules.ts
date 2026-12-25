export const WRITE_ORDER =
  "- When a call depends on another call's result, or must happen after it, make them in separate steps: call the first, wait for its result, then call the next. Only calls that are independent of each other go in the same step.";
