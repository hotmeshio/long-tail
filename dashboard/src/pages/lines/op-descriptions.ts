/** What each command of the line protocol asks of a machine. */
export const OP_DESCRIPTIONS: Record<string, string> = {
  start: 'Take work: begin or continue the queue.',
  stop: 'Finish the current unit, then take no more. The queue is kept.',
  pause: 'Halt at the next safe point and hold the current unit.',
  resume: 'Continue after a pause.',
  changeover: 'Load a recipe version the machine holds.',
  cancel: 'Withdraw a queued job, or stop it if it is running.',
  snapshot: 'Report its full state now.',
};

/** The protocol's description of an op, for an op whose args declare none of their own. */
export function protocolDescription(op: string, schema?: Record<string, unknown>): string | null {
  if (typeof schema?.description === 'string' && schema.description) return null;
  return OP_DESCRIPTIONS[op] ?? null;
}
