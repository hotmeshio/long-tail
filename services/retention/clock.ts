/** Time sources the runner reads, replaceable in tests. */
export const retentionClock = {
  now: (): number => Date.now(),
  sleep: (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms)),
};
