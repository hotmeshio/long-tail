/** The wait after a failed pass: doubles from min to max, back to min after a good pass. */
export class Backoff {
  private failures = 0;

  constructor(private readonly minMs: number, private readonly maxMs: number) {}

  next(): number {
    const wait = Math.min(this.maxMs, this.minMs * 2 ** this.failures);
    if (wait < this.maxMs) this.failures += 1;
    return wait;
  }

  reset(): void {
    this.failures = 0;
  }
}
