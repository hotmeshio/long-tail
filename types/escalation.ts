import type { Types } from '@hotmeshio/hotmesh';

/**
 * Resolution provenance delivered to a waiting workflow under the reserved
 * `$resolution` signal key — who resolved the escalation and which row
 * delivered it. Declare it in the `conditional` payload generic to consume it.
 * Re-exported from the HotMesh SDK so workflow authors import one package.
 */
export type EscalationResolution = Types.EscalationResolution;

/**
 * Outcome vocabulary for batch-item submissions (`resolveBatchItem`).
 * `completed` = this was the last declared item: the row resolved and the
 * waiting workflow was woken with the full collection. `accepted` = interim
 * fill; the row stays pending. Re-exported from the HotMesh SDK.
 */
export type BatchItemOutcome = Types.BatchItemOutcome;

/**
 * The open accumulator's declaration (`conditional`'s `accumulate` field):
 * `max` is the count trigger (absent = unbounded), `resolveAtMax: false`
 * makes it a cap only, `unique: false` lets a repeated key replace its
 * entry. Re-exported from the HotMesh SDK.
 */
export type AccumulateConfig = Types.AccumulateConfig;

/**
 * One batch entry satisfied before the wait begins (`conditional`'s `filled`
 * field, keyed by item key): its `payload`, the `at` it was satisfied from
 * the source of record, and an optional `actor`. Re-exported from the
 * HotMesh SDK.
 */
export type BatchFilledEntry = Types.BatchFilledEntry;

/**
 * One flag on a pending batch key (`envelope.batch_flags[itemKey]`): its
 * `label`, optional `payload` and `actor`, and the database `at`. A flagged
 * key stays pending and still fills. Re-exported from the HotMesh SDK.
 */
export type BatchItemFlag = Types.BatchItemFlag;

/**
 * Outcome vocabulary for `flagBatchItem`: `flagged` (stored, the wait
 * continues) or `completed` (the wait declared `wakeOnFlag`: the row
 * resolved and the workflow woke with the items so far, `$flags` and
 * `$trigger: 'flag'`), or why nothing was written. Re-exported from the SDK.
 */
export type FlagBatchItemOutcome = Types.FlagBatchItemOutcome;

/** Outcome vocabulary for `unflagBatchItem`. Re-exported from the HotMesh SDK. */
export type UnflagBatchItemOutcome = Types.UnflagBatchItemOutcome;

/**
 * What an accumulator wait resolves with on every terminal path except
 * cancel: the ordered `$accumulated` collection and the `$trigger` that
 * ended the wait (`count` | `timeout` | `resolve`). `P` types each item's
 * payload; `R` types the manual resolver payload merged in on `resolve`.
 */
export type AccumulatorResult<
  P = Record<string, unknown>,
  R extends Record<string, unknown> = Record<string, unknown>,
> = Types.AccumulatorResult<P, R>;
export type AccumulatedItem<P = Record<string, unknown>> = Types.AccumulatedItem<P>;
export type AccumulatorTrigger = Types.AccumulatorTrigger;

/**
 * Outcome vocabulary for accumulator adds (`accumulateItem`). `completed` =
 * this add reached `max`: the row resolved and the waiting workflow woke
 * with the collection. `accepted` = the item landed; the row stays pending.
 * `reciprocal-*` = the second row blocked the add and neither row changed.
 */
export type AccumulateItemOutcome = Types.AccumulateItemOutcome;
export type RemoveAccumulatedItemOutcome = Types.RemoveAccumulatedItemOutcome;

/**
 * Reserved batch-accumulator keys, written by the SDK's `batch` fold at
 * escalation creation. Facets (`batch_pending`, `batch_count`, `batch_keys`)
 * live on the GIN-indexed metadata surface; the payload accumulator
 * (`batch_items`) lives on the unindexed envelope — payloads are plumbing,
 * not facets.
 */
/** Longest item key the escalation store accepts (the SDK's ESCALATION_BATCH_ITEM_KEY_MAX_LENGTH). */
export const ESCALATION_ITEM_KEY_MAX_LENGTH = 128;

export const ESCALATION_BATCH_KEYS = {
  /** Metadata: item keys still awaiting submission (queryable via `@>`). */
  PENDING: 'batch_pending',
  /** Metadata: count of items still awaiting submission. */
  COUNT: 'batch_count',
  /** Metadata: the immutable declared item-key list. */
  KEYS: 'batch_keys',
  /** Envelope: the accumulated `Record<itemKey, payload>` map. */
  ITEMS: 'batch_items',
  /** Envelope: `Record<itemKey, iso8601>` fill timestamps from the database clock. */
  FILLED_AT: 'batch_filled_at',
  /** Envelope: `Record<itemKey, userId>`, the actor of each attributed fill. */
  FILLED_BY: 'batch_filled_by',
  /** Envelope: set by `partialOnTimeout`; the timer delivers the filled items. */
  PARTIAL_ON_TIMEOUT: 'batch_partial_on_timeout',
  /** Envelope: `Record<itemKey, BatchItemFlag>`, the flags on pending keys. */
  FLAGS: 'batch_flags',
  /** Envelope: set by `wakeOnFlag`; a flag ends the wait. */
  WAKE_ON_FLAG: 'batch_wake_on_flag',
  /** Envelope: set by `wakeOnFill` (`true` or its keys); a fill ends the wait. */
  WAKE_ON_FILL: 'batch_wake_on_fill',
} as const;

/** Reserved resolver-payload key: what ended a batch or accumulator wait. */
export const ESCALATION_TRIGGER_KEY = '$trigger';

/** The trigger a fill records when it wakes a `wakeOnFill` wait. */
export const ESCALATION_TRIGGER_FILL = 'fill';

/** The successful outcomes of a batch-item fill. */
export const BATCH_ITEM_OUTCOMES = {
  /** The last item: the row resolved and the wait resumed with every item. */
  COMPLETED: 'completed',
  /** An interim fill: the row stays pending. */
  ACCEPTED: 'accepted',
  /** The wait declared `wakeOnFill` for this key: the row resolved early with the items so far. */
  WOKE: 'woke',
} as const;

/**
 * Reserved open-accumulator keys, written by the SDK's `accumulate` fold at
 * escalation creation. Facets (`accumulate_count`, `accumulate_max`,
 * `accumulate_keys`) live on the GIN-indexed metadata surface; the item
 * store (`accumulate_items`) and the folded options (`accumulate_config`)
 * live on the unindexed envelope.
 */
export const ESCALATION_ACCUMULATE_KEYS = {
  /** Metadata: items held right now. */
  COUNT: 'accumulate_count',
  /** Metadata: the count trigger, or null when unbounded. */
  MAX: 'accumulate_max',
  /** Metadata: held item keys (queryable via `@>`). */
  KEYS: 'accumulate_keys',
  /** Envelope: `Record<itemKey, { payload?, at, actor?, reciprocalId? }>`. */
  ITEMS: 'accumulate_items',
  /** Envelope: the folded `{ unique, resolveAtMax }` options. */
  CONFIG: 'accumulate_config',
} as const;

/** Metadata keys for a reading attached on release and its outcome at resolve. */
export const ESCALATION_READING_KEYS = {
  /** `LTReleaseReading`, written by a release that carries one. */
  READING: 'reading',
  /** Stamped at resolve when the row holds a reading with a payload. */
  OUTCOME: 'reading_outcome',
} as const;

/** Values of `reading_outcome`. */
export const READING_OUTCOMES = {
  /** The resolution carries every value the reading proposed. */
  AGREED: 'agreed',
  OVERRIDDEN: 'overridden',
} as const;

/** What the releaser read on the row: a proposed payload, its evidence, a note. */
export interface LTReleaseReading {
  payload?: Record<string, unknown>;
  evidence?: unknown;
  note?: string;
  /** Set by the server: the releaser's user id and the time. */
  by?: string;
  at?: string;
}

/** Reserved `$`-prefixed keys on a delivered accumulator collection. */
export const ACCUMULATOR_RESULT_KEYS = {
  ACCUMULATED: '$accumulated',
  TRIGGER: '$trigger',
} as const;

/**
 * Reserved keys inside `lt_escalations.metadata`. Everything else in the bag
 * is caller-owned. These ride the GIN-indexed surface so they survive the
 * engine's atomic Leg1 write untouched and are queryable like any facet.
 */
export const ESCALATION_METADATA_KEYS = {
  /**
   * Pins the lt_role_schemas version this escalation was created against.
   * The resolver UI renders that exact snapshot even after the role's schema
   * moves on; absent, the latest role schema applies. Set ergonomically via
   * `conditional`'s `schemaVersion` config field.
   */
  SCHEMA_VERSION: 'schema_version',
  /**
   * Per-escalation resolver form override: a full JSON Schema embedded on the
   * row. The original location; it wins over `envelope.form_schema` when both
   * are set. New rows should embed in the envelope, off the indexed metadata.
   */
  FORM_SCHEMA: 'form_schema',
} as const;

/**
 * Reserved keys inside the escalation `envelope` — the unindexed, render-only
 * bag (like `formDefaults`). System form plumbing lives here, never on the
 * GIN-indexed metadata facet surface.
 */
export const ESCALATION_ENVELOPE_KEYS = {
  /**
   * Versioned knowledge lookup refs: `EscalationLookupRef[]`. Each ref names
   * a knowledge entry, pinned to one edition or following the current one;
   * its presence on the row grants the escalation's role the right to fetch
   * that entry's edition via
   * GET /escalations/:id/lookups, and the resolved content addresses in
   * forms as the `lookup.<as ?? key>` context domain. Set ergonomically via
   * `conditional`'s `lookups` config field.
   */
  LOOKUPS: 'lookups',
  /**
   * Stored file refs: `EscalationFileRef[]`. Each ref names one object in
   * file storage; its presence on the row grants readers of the escalation
   * a time-limited signed link to it via GET /escalations/:id/files, and the
   * signed file addresses in forms as the `file.<as>` context domain. Set
   * ergonomically via `conditional`'s `files` config field.
   */
  FILES: 'files',
  /**
   * Per-escalation resolver form override: a full JSON Schema that replaces
   * the role's form for this row. Read after `metadata.form_schema`, before
   * the role's pinned or latest form. Set ergonomically via `conditional`'s
   * `formSchema` config field.
   */
  FORM_SCHEMA: 'form_schema',
} as const;

/** A lookup ref `version` that follows the entry's newest edition. */
export const LOOKUP_VERSION_CURRENT = 'current' as const;

/**
 * One knowledge lookup reference. `version` pins an immutable edition by its
 * number or by the label an edition carries; absent or `'current'`, the ref
 * follows the entry's newest edition: a pending row reads the edition in
 * force when it renders, and a closed row reads the edition that was current
 * when it closed. `as` renames the ref's form-context address when the key
 * alone is ambiguous.
 */
export interface EscalationLookupRef {
  domain: string;
  key: string;
  version?: number | string;
  as?: string;
}

/** True when the ref follows the newest edition rather than pinning one. */
export function isCurrentLookupRef(ref: Pick<EscalationLookupRef, 'version'>): boolean {
  return ref.version === undefined || ref.version === LOOKUP_VERSION_CURRENT;
}

/** True when the ref pins an edition by the label it carries. */
export function isLabelLookupRef(ref: Pick<EscalationLookupRef, 'version'>): boolean {
  return typeof ref.version === 'string' && ref.version.length > 0 && ref.version !== LOOKUP_VERSION_CURRENT;
}

/**
 * Fail-loud structural validation for lookup refs, run before the escalation
 * row is written on every creation path. Dependency-free: the `conditional`
 * fold runs workflow-side.
 */
export function assertLookupRefs(refs: unknown): asserts refs is EscalationLookupRef[] {
  if (!Array.isArray(refs)) {
    throw new Error('lookups must be an array of { domain, key, version? } refs');
  }
  for (const ref of refs) {
    const r = (ref ?? {}) as Record<string, unknown>;
    if (typeof r.domain !== 'string' || r.domain.length === 0
      || typeof r.key !== 'string' || r.key.length === 0) {
      throw new Error('Each lookup ref requires a non-empty domain and key');
    }
    const pinned = typeof r.version === 'number' && Number.isInteger(r.version) && r.version >= 1;
    const labelled = typeof r.version === 'string' && r.version.length > 0;
    if (r.version !== undefined && !pinned && !labelled) {
      throw new Error(
        `Lookup ref ${r.domain}/${r.key}: version must be a positive integer, an edition label, 'current', or absent`,
      );
    }
    if (r.as !== undefined && (typeof r.as !== 'string' || r.as.length === 0)) {
      throw new Error(`Lookup ref ${r.domain}/${r.key}: "as" must be a non-empty string when present`);
    }
  }
}

/** Most file refs one escalation may carry. */
export const ESCALATION_FILE_REFS_MAX = 32;

/**
 * One stored file an escalation shows its reader: a PDF to verify, a scanned
 * card, a photo. `path` is the storage key; `as` is the form-context address
 * (`file.<as>`). `expiresIn` asks for the signed link's lifetime in seconds;
 * the server bounds it. `contentType` and `name` override what the path
 * implies, for keys without an extension.
 */
export interface EscalationFileRef {
  path: string;
  as: string;
  name?: string;
  contentType?: string;
  expiresIn?: number;
}

const FILE_REF_ALIAS = /^[A-Za-z_][A-Za-z0-9_-]*$/;
const CONTENT_TYPE = /^[a-z]+\/[a-z0-9.+-]+$/i;

/** The storage key a ref names, or null when it leaves the store or is not a key. */
export function normalizeFileRefPath(path: unknown): string | null {
  if (typeof path !== 'string') return null;
  const key = path.replace(/^\/+/, '');
  if (key.length === 0 || key.length > 1024 || key.includes('\0') || key.includes('\\')) return null;
  if (key.split('/').some((segment) => segment === '..' || segment === '.')) return null;
  return key;
}

/** Why one file ref is malformed, or null when it is well formed. */
export function fileRefProblem(ref: unknown): string | null {
  const r = (ref ?? {}) as Record<string, unknown>;
  const label = typeof r.as === 'string' && r.as ? r.as : String(r.path ?? '?');
  if (normalizeFileRefPath(r.path) === null) {
    return `File ref ${label}: path must be a storage key without "." or ".." segments`;
  }
  if (typeof r.as !== 'string' || !FILE_REF_ALIAS.test(r.as)) {
    return `File ref ${label}: "as" must start with a letter or underscore and hold letters, digits, "_" or "-"`;
  }
  if (r.name !== undefined && (typeof r.name !== 'string' || r.name.length === 0 || r.name.length > 255)) {
    return `File ref ${label}: name must be a non-empty string of at most 255 characters`;
  }
  if (r.contentType !== undefined && (typeof r.contentType !== 'string' || !CONTENT_TYPE.test(r.contentType))) {
    return `File ref ${label}: contentType must be a media type such as application/pdf`;
  }
  if (r.expiresIn !== undefined
    && (typeof r.expiresIn !== 'number' || !Number.isInteger(r.expiresIn) || r.expiresIn < 1)) {
    return `File ref ${label}: expiresIn must be a positive whole number of seconds`;
  }
  return null;
}

/**
 * Fail-loud structural validation for file refs, run before the escalation
 * row is written on every creation path. Dependency-free: the `conditional`
 * fold runs workflow-side.
 */
export function assertFileRefs(refs: unknown): asserts refs is EscalationFileRef[] {
  if (!Array.isArray(refs)) {
    throw new Error('files must be an array of { path, as } refs');
  }
  if (refs.length > ESCALATION_FILE_REFS_MAX) {
    throw new Error(`files holds ${refs.length} refs; an escalation carries at most ${ESCALATION_FILE_REFS_MAX}`);
  }
  const seen = new Set<string>();
  for (const ref of refs) {
    const problem = fileRefProblem(ref);
    if (problem) throw new Error(problem);
    const alias = (ref as EscalationFileRef).as;
    if (seen.has(alias)) throw new Error(`File ref ${alias}: "as" names more than one file`);
    seen.add(alias);
  }
}

export type LTEscalationStatus =
  | 'pending'
  | 'resolved'
  | 'cancelled'
  /** SLA timer on a `conditional`/`condition` wait fired first — the workflow resumed with `false`; the row is terminal */
  | 'expired';

export type LTEscalationPriority = 1 | 2 | 3 | 4;

export interface LTEscalationRecord {
  id: string;

  // classification
  type: string;
  subtype: string;
  description: string | null;

  // state
  status: LTEscalationStatus;
  priority: LTEscalationPriority;

  // references
  task_id: string | null;
  origin_id: string | null;
  parent_id: string | null;

  // workflow routing (for signaling the paused workflow)
  workflow_id: string | null;
  task_queue: string | null;
  workflow_type: string | null;

  // efficient (atomic) escalation resume key — set when the row was written
  // inside a workflow's Leg1 checkpoint via `condition(signalId, config)` /
  // `conditional(signalId, config)`. The value is the signal id used to resume
  // the waiting workflow in place. Null for service-created rows.
  signal_key: string | null;

  // routing / ownership
  role: string;
  // The account that created the row through the API; null for a row a workflow created.
  created_by: string | null;
  assigned_to: string | null;
  assigned_until: Date | null;

  // timeline
  resolved_at: Date | null;
  claimed_at: Date | null;

  // payload
  envelope: string;
  metadata: Record<string, any> | null;
  escalation_payload: string | null;
  resolver_payload: string | null;

  // telemetry
  trace_id: string | null;
  span_id: string | null;

  created_at: Date;
  updated_at: Date;
}

/**
 * An escalation is "effectively claimed" when assigned_to is set
 * and assigned_until is in the future. Status remains 'pending'.
 */
export function isEffectivelyClaimed(esc: LTEscalationRecord): boolean {
  return !!(
    esc.assigned_to &&
    esc.assigned_until &&
    esc.assigned_until > new Date()
  );
}

/**
 * An escalation is "available" when status is pending and
 * either unassigned or the assignment has expired.
 */
export function isAvailable(esc: LTEscalationRecord): boolean {
  return (
    esc.status === 'pending' &&
    (!esc.assigned_to || !esc.assigned_until || esc.assigned_until <= new Date())
  );
}
