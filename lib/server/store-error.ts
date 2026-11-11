export type StoreErrorCode =
  | "database_not_configured"
  | "not_found"
  | "full"
  | "started"
  | "conflict"
  | "code_taken";

export class StoreError extends Error {
  constructor(
    public readonly code: StoreErrorCode,
    message?: string,
  ) {
    super(message ?? code);
    this.name = "StoreError";
  }
}
