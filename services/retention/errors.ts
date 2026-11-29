/** A retention request refused: bad input, a run in progress, an expired plan, a floor, or signing unavailable. */
export class RetentionError extends Error {
  constructor(public status: 400 | 404 | 409 | 410 | 422 | 503, message: string) {
    super(message);
    this.name = 'RetentionError';
  }
}

/** A scope that reaches inside the deployment's minimum retention for a target. */
export class RetentionMinimumError extends RetentionError {
  constructor(message: string) {
    super(422, message);
    this.name = 'RetentionMinimumError';
  }
}
