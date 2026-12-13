/**
 * Machine messages handled in place: a codec names a handler on a request or
 * notice (`handle`), and the deployment registers it by name. A handler that
 * answers or records leaves no row; one that parks, throws or runs past its
 * time leaves the message to today's path, a parked row.
 */

export const HANDLED_KIND = { REQUEST: 'request', NOTICE: 'notice' } as const;
export type HandledKind = typeof HANDLED_KIND[keyof typeof HANDLED_KIND];

/** How long a handler may run before its message is parked instead. */
export const DEFAULT_HANDLER_TIMEOUT_MS = 5_000;

export interface MachineMessageInput {
  kind: HandledKind;
  siteId: string;
  lineId: string;
  machineId: string;
  /** The id the message is known by; the same on every delivery of it. */
  ref: string;
  /** A request's op: the command its answer is sent as. */
  op?: string;
  /** A notice's kind. */
  noticeKind?: string;
  /** The message's body. */
  event: Record<string, unknown>;
  /** Aborted once the handler's time is up; its result is then ignored. */
  signal: AbortSignal;
}

export interface HandledAnswer {
  args: Record<string, unknown>;
  /** Another op the line allows; the request's op by default. */
  op?: string;
}

/** A request is answered or parked; a notice is recorded or parked. */
export type MachineHandlerResult =
  | { answer: HandledAnswer }
  | { recorded: true }
  | { park: true; reason?: string };

/**
 * A deployment's handler. It may run more than once for one `ref` (a message
 * delivered again), so any write it makes is keyed by `ref`. It reads and
 * answers; work that waits parks instead, since one line's messages are
 * handled one at a time.
 */
export type MachineHandler = (input: MachineMessageInput) => MachineHandlerResult | Promise<MachineHandlerResult>;

export type HandlerOutcome =
  | { answer: HandledAnswer }
  | { recorded: true }
  | { park: true; reason: string };

const parked = (reason: string): HandlerOutcome => ({ park: true, reason });
const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/** The handler's result as an outcome its message kind allows; anything else parks. */
export function handlerOutcome(kind: HandledKind, result: unknown): HandlerOutcome {
  if (!isObject(result)) return parked('the handler returned nothing');
  if (result.park === true) return parked(typeof result.reason === 'string' && result.reason ? result.reason : 'the handler asked to park');
  if (kind === HANDLED_KIND.NOTICE) {
    return result.recorded === true ? { recorded: true } : parked('a notice is recorded or parked');
  }
  const answer = result.answer;
  if (!isObject(answer) || (answer.args !== undefined && !isObject(answer.args)) || (answer.op !== undefined && typeof answer.op !== 'string')) {
    return parked('a request is answered with { args, op? } or parked');
  }
  return { answer: { args: (answer.args as Record<string, unknown>) ?? {}, ...(answer.op ? { op: answer.op as string } : {}) } };
}

/**
 * Run a handler within `timeoutMs`. Past it, the signal is aborted and the
 * message parks; whatever the handler returns afterward is ignored.
 */
export async function runHandler(handler: MachineHandler, input: Omit<MachineMessageInput, 'signal'>, timeoutMs: number): Promise<HandlerOutcome> {
  const controller = new AbortController();
  let timer: NodeJS.Timeout | undefined;
  const expired = new Promise<HandlerOutcome>((resolve) => {
    timer = setTimeout(() => {
      controller.abort();
      resolve(parked(`the handler ran past ${timeoutMs} ms`));
    }, timeoutMs);
  });
  const ran = Promise.resolve()
    .then(() => handler({ ...input, signal: controller.signal }))
    .then((result) => handlerOutcome(input.kind, result), (err) => parked(`the handler threw: ${err instanceof Error ? err.message : String(err)}`));
  try {
    return await Promise.race([ran, expired]);
  } finally {
    clearTimeout(timer);
  }
}
