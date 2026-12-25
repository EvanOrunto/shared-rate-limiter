export type LimitErrorCode = 'INVALID_REQUEST' | 'POLICY_NOT_FOUND';

/** A refusal the caller can act on. Its message is safe to send to them. */
export class LimitError extends Error {
  constructor(
    readonly code: LimitErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'LimitError';
  }
}
