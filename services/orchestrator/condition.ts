import { Durable } from '@hotmeshio/hotmesh';
import type { Types } from '@hotmeshio/hotmesh';

import {
  ESCALATION_METADATA_KEYS,
  ESCALATION_ENVELOPE_KEYS,
  assertLookupRefs,
  assertFileRefs,
  type AccumulateConfig,
  type AccumulatorResult,
  type EscalationLookupRef,
  type EscalationFileRef,
} from '../../types/escalation';
import { embeddedFormError } from '../../shared/form-validation/embedded-form';
import * as interceptorActivities from '../interceptor/activities';

type ActivitiesType = typeof interceptorActivities;

const LT_ACTIVITY_QUEUE = 'lt-interceptor';

/**
 * HotMesh's escalation config plus long-tail sugar. `schemaVersion` pins the
 * role form version (lt_role_schemas) the resolve UI renders; `lookups` names
 * the knowledge entries the form may read (the `lookup.*` context domain, see
 * docs/hitl/lookups.md), each pinned to an edition or following the current
 * one; `files` names the stored files the form shows (the `file.*` context
 * domain, see docs/hitl/files.md). All are set by the workflow author and
 * folded before the config reaches the engine:
 * schemaVersion into the GIN-indexed metadata (a queryable facet), lookups
 * and files into the unindexed envelope (form plumbing, never a facet). Folding is a
 * pure transform — no query, no activity — so a pinned `conditional` costs
 * exactly what an unpinned one does. Omit `schemaVersion` and the resolve UI
 * renders the role's latest form when the escalation is fetched.
 */
export type ConditionEscalationConfig = Types.ConditionQueueConfig & {
  schemaVersion?: number;
  lookups?: EscalationLookupRef[];
  files?: EscalationFileRef[];
  /** A form for this row in place of the role's, stored as `envelope.form_schema`. */
  formSchema?: Record<string, unknown>;
};

/**
 * Fold the sugar before the config reaches the engine: schemaVersion into the
 * GIN-indexed metadata (it is a queryable pin), lookups, files and formSchema
 * into the unindexed envelope (they are form plumbing, never a facet).
 * Everything else passes through.
 */
function toEngineConfig(
  escalation?: ConditionEscalationConfig,
): Types.ConditionQueueConfig | undefined {
  if (
    !escalation ||
    (escalation.schemaVersion == null && escalation.lookups == null && escalation.files == null && escalation.formSchema == null)
  ) {
    return escalation;
  }
  const { schemaVersion, lookups, files, formSchema, ...config } = escalation;
  if (lookups != null) assertLookupRefs(lookups);
  if (files != null) assertFileRefs(files);
  if (formSchema != null) {
    const why = embeddedFormError(formSchema);
    if (why) throw new Error(why);
  }
  const envelope = {
    ...config.envelope,
    ...(lookups != null ? { [ESCALATION_ENVELOPE_KEYS.LOOKUPS]: lookups } : {}),
    ...(files != null ? { [ESCALATION_ENVELOPE_KEYS.FILES]: files } : {}),
    ...(formSchema != null ? { [ESCALATION_ENVELOPE_KEYS.FORM_SCHEMA]: formSchema } : {}),
  };
  return {
    ...config,
    ...(schemaVersion != null
      ? { metadata: { ...config.metadata, [ESCALATION_METADATA_KEYS.SCHEMA_VERSION]: schemaVersion } }
      : {}),
    ...(lookups != null || files != null || formSchema != null ? { envelope } : {}),
  };
}

/**
 * Wait for a signal and resolve the associated escalation automatically.
 *
 * Two ways to call it:
 *
 * **Efficient (atomic) — pass an escalation config.** The escalation row is
 * written inside this workflow's Leg1 checkpoint (one commit, crash-safe — no
 * separate create activity, no enrich). `signal_key` is the signal id, so the
 * dashboard resolve endpoint (Path 0), `resolveEscalationBySignalKey`, and any
 * webhook resume the SAME job in place. `system.escalation.{role}.{id}.created` fires
 * from the engine automatically.
 *
 * ```typescript
 * const decision = await conditional<{ approved: boolean }>(signalId, {
 *   role: 'reviewer',
 *   type: 'orderPipeline',
 *   subtype: stationName,
 *   priority: 2,
 *   description: instructions,
 *   metadata: { orderId, station: stationName },
 *   envelope: { instructions },
 * });
 * ```
 *
 * **Pin the role form version — a compile-time literal.** A role's escalation
 * form is versioned (lt_role_schemas); its first form is version 1. Pass the
 * version as a literal, paired with the generic `<T>` payload type, both bumped
 * together when the form evolves. The literal folds into metadata for the same
 * cost as an unpinned wait. Omit it and the resolve UI renders the role's latest
 * form when the escalation is fetched.
 *
 * ```typescript
 * import { INTAKE_SCHEMA_VERSION, type IntakeResolverV1 } from './forms';
 *
 * const decision = await conditional<IntakeResolverV1>(signalId, {
 *   role: INTAKE_ROLE,
 *   description: instructions,
 *   schemaVersion: INTAKE_SCHEMA_VERSION, // the form version this code is written for
 * });
 * ```
 *
 * **Knowledge lookups — option lists the form reads.** Each ref names a
 * knowledge entry; the resolve UI fetches it and the form addresses the
 * content as the `lookup.*` context domain (`x-lt-options:
 * "lookup.materials.items"`). Leave `version` out (or set `'current'`) and
 * the form reads the newest edition, so a long-open row sees today's list
 * and a closed row the list current when it closed. Pin a `version` when the
 * form must read one exact edition.
 *
 * ```typescript
 * const decision = await conditional<PickerResolverV1>(signalId, {
 *   role: 'catalog-picker',
 *   description: instructions,
 *   lookups: [{ domain: 'catalog', key: 'materials' }],
 * });
 * ```
 *
 * **Stored files: documents the form shows.** Each ref names an object in
 * file storage and the address the form reads it at (`file.<as>`). The
 * resolve UI fetches time-limited signed links when the page opens and again
 * on claim; a `document` widget renders PDFs and images inline.
 *
 * ```typescript
 * const decision = await conditional<IntakeReviewV1>(signalId, {
 *   role: 'intake-verifier',
 *   description: instructions,
 *   envelope: { formDefaults: extracted, confidence: scores },
 *   files: [{ path: `referrals/${referralId}.pdf`, as: 'referral' }],
 * });
 * ```
 *
 * **With an SLA (hotmesh 0.25.1+) — add `timeout` to the config.** The same
 * single wait arms a resume timer alongside the escalation row: when the timer
 * fires first, this helper returns `false`, the row transitions to
 * `status='expired'` (engine-side, atomically), and a late resolve fails as
 * `already-expired`. A signal that arrives first resolves normally and the
 * timer is inert.
 *
 * ```typescript
 * const decision = await conditional<{ approved: boolean }>(signalId, {
 *   role: 'reviewer',
 *   description: instructions,
 *   metadata: { orderId },
 *   timeout: '24h',                       // SLA deadline for this worklist row
 * });
 * if (decision === false) {
 *   // deadline passed — the row is already status='expired'; branch to the
 *   // fallback path (auto-reject, escalate the order, notify, …)
 * }
 * ```
 *
 * **Batch accumulation — one wait, N contributions (hotmesh 0.28.0+).** Declare
 * `batch` item keys and the escalation resolves only when every declared item
 * has been submitted via `resolveBatchItem` (HTTP: POST
 * /:id/resolve-batch-item or /resolve-batch-item-by-metadata). Interim
 * submissions are cheap atomic fills — the row stays pending,
 * `metadata.batch_pending`/`batch_count` track progress as queryable facets,
 * and payloads accumulate in `envelope.batch_items`. The LAST item resolves
 * the row and resumes this wait with the full collection, all in one
 * statement. Each item validates against the SAME versioned role form a
 * single-item resolver gets (`schemaVersion` pins apply per item). Type the
 * generic as the collection:
 *
 * ```typescript
 * const parts = await conditional<Record<'cut' | 'weld' | 'paint', StationResultV1>>(signalId, {
 *   role: 'assembly',
 *   description: instructions,
 *   metadata: { orderId },
 *   batch: ['cut', 'weld', 'paint'],
 *   timeout: '24h',                       // SLA covers the whole collection
 * });
 * if (parts === false) { /* expired — partial items audit on the row *​/ }
 * if (parts === null) { /* cancelled *​/ }
 * ```
 *
 * `timeout`/cancel semantics are unchanged (`false`/`null`); partially filled
 * items persist on the terminal row for audit. Add `partialOnTimeout: true`
 * (hotmesh 0.29.0+) and the timer instead resumes with the items filled so
 * far plus `$trigger: 'timeout'`. A plain resolve on a batch row remains an
 * admin override that resolves the whole row with its payload. Entries
 * already satisfied go in `filled` (hotmesh 0.31.0+), keyed by item key
 * with `payload`, `at` from the source of record, and an optional `actor`;
 * the row starts with that progress and delivers them with the collection.
 * Add `wakeOnFill: true` (or a list of keys, hotmesh 0.32.0+) and a fill
 * resumes the wait with the items so far, `$filled: [itemKey]`, `$filledAt`,
 * `$filledBy` and `$trigger: 'fill'`, so the workflow acts on each item as it
 * lands; park the next round with every fill carried forward in `filled`,
 * built from `$filledAt` and `$filledBy`. The last key completes as on any
 * batch.
 *
 * **Open accumulation — items arrive over time (hotmesh 0.29.0+).** Declare
 * `accumulate` and the escalation holds items added via `accumulateItem`
 * (HTTP: POST /:id/accumulate, /accumulate-by-signal-key,
 * /accumulate-by-metadata) until `max` items are held, the `timeout` fires,
 * or someone resolves the row. Every path except cancel delivers the ordered
 * collection with the trigger that ended the wait, so a timeout is a
 * delivery window, never a failure. Progress rides `metadata.accumulate_count`
 * / `accumulate_max` / `accumulate_keys` as queryable facets; entries live in
 * `envelope.accumulate_items`. Use {@link conditionalAccumulator} for the
 * typed form:
 *
 * ```typescript
 * const bin = await conditionalAccumulator<BagV1>(signalId, {
 *   role: 'bin',
 *   metadata: { binKey },
 *   accumulate: { max: 12 },
 *   timeout: '4h',
 * });
 * if (bin === null) { /* cancelled *​/ }
 * else bin.$trigger; // 'count' | 'timeout' | 'resolve'
 * ```
 *
 * **Resolution provenance — the reserved `$resolution` key.** When the resolve
 * carries the resolver's identity (the API layer supplies it for interactive
 * and webhook resolves), the payload delivered here includes
 * `$resolution: { escalationId, resolvedBy, resolvedByEmail? }`. Declare it in
 * the generic to consume it — e.g. assign follow-on work to whoever resolved:
 *
 * ```typescript
 * import type { EscalationResolution } from '@hotmeshio/hotmesh/types';
 *
 * const decision = await conditional<{
 *   approved: boolean;
 *   $resolution?: EscalationResolution;
 * }>(signalId, { role: 'print-operator' });
 * const resolver = decision && decision.$resolution?.resolvedBy;
 * ```
 *
 * `$resolution` never lands in the stored `resolver_payload` audit column —
 * on the legacy path below it is stripped before the durable resolve and
 * re-attached to the returned payload.
 *
 * **Legacy (two-step) — no config.** Create the escalation first (e.g. via
 * `ltCreateEscalation`) with `signal_id`/`signal_routing` metadata, then wait.
 * On resume the signal payload carries an injected `$escalation_id`; this helper
 * strips it, resolves the escalation as a durable activity, and returns the
 * clean resolver payload. If no `$escalation_id` is present (efficient path, or
 * a manual signal), the payload is returned as-is — the escalation was already
 * resolved server-side.
 *
 * ```typescript
 * await activities.ltCreateEscalation({ type: 'approval', role: 'reviewer', metadata: { signal_id: signalId } });
 * const decision = await conditional<{ approved: boolean }>(signalId);
 * ```
 */
export async function conditional<T = Record<string, any>>(
  signalId: string,
  escalation?: ConditionEscalationConfig,
): Promise<T | false | null> {
  const raw = await Durable.workflow.condition<T & { $escalation_id?: string }>(
    signalId,
    toEngineConfig(escalation),
  ) as (T & { $escalation_id?: string }) | false | null;

  // false = timeout, null = escalation was cancelled — propagate both as-is
  if (raw === null || raw === false) return raw;

  const escalationId = raw.$escalation_id;
  if (escalationId) {
    // Resolve the escalation as a durable activity (crash-safe)
    const { ltResolveEscalation } = Durable.workflow.proxyActivities<ActivitiesType>({
      activities: interceptorActivities,
      taskQueue: LT_ACTIVITY_QUEUE,
      retry: { maximumAttempts: 3 },
    });

    // Strip the injected control keys ($escalation_id, $escalation_metadata,
    // $resolution) before the payload is stored. The outcome patch
    // ($escalation_metadata, set by the resolve orchestrator's signal paths)
    // rides INTO the single atomic resolve below so it merges in the same
    // guarded UPDATE — never a separate write. $resolution is provenance for
    // the CALLER, not the audit column: it re-attaches to the returned payload.
    const { $escalation_id: _id, $escalation_metadata: metadata, $resolution: resolution, ...resolverPayload } = raw as
      typeof raw & { $escalation_metadata?: Record<string, any>; $resolution?: Record<string, any> };
    await ltResolveEscalation({
      escalationId,
      resolverPayload: resolverPayload as Record<string, any>,
      metadata: metadata as Record<string, any> | undefined,
    });

    return (resolution
      ? { ...resolverPayload, $resolution: resolution }
      : resolverPayload) as unknown as T;
  }

  return raw as T;
}

/** @deprecated Alias of {@link conditional}. */
export const conditionLT = conditional;

/** {@link ConditionEscalationConfig} with the accumulator declaration required. */
export type ConditionAccumulatorConfig = ConditionEscalationConfig & { accumulate: AccumulateConfig };

/**
 * {@link conditional} for an open accumulator: the same wait, typed for the
 * contract an accumulator row keeps. It resolves with the ordered
 * `$accumulated` collection and its `$trigger` on every terminal path
 * (`count`, `timeout`, `resolve`), so `false` is not in the return type;
 * cancellation still yields `null`. `P` types each item's payload, `R` the
 * manual resolver payload merged in on `resolve`.
 */
export async function conditionalAccumulator<
  P = Record<string, any>,
  R extends Record<string, any> = Record<string, any>,
>(
  signalId: string,
  escalation: ConditionAccumulatorConfig,
): Promise<AccumulatorResult<P, R> | null> {
  const result = await conditional<AccumulatorResult<P, R>>(signalId, escalation);
  if (result === false) {
    throw new Error(`Accumulator wait ${signalId} resumed with false; expected a delivered collection`);
  }
  return result;
}
