import type { RetentionPacing, RetentionPolicy } from '../../../../api/retention';
import { clampToBounds } from './helpers';
import { Labeled } from './layout';

/** Raw pacing input. Empty maxMinutes runs the plan to completion. */
export interface PacingDraft {
  targetBatchMs: string;
  maxRowsPerBatch: string;
  restRatio: string;
  maxMinutes: string;
}

export function defaultPacingDraft(policy: RetentionPolicy): PacingDraft {
  const p = policy.pacing;
  return {
    targetBatchMs: String(p.targetBatchMs.default),
    maxRowsPerBatch: String(p.maxRowsPerBatch.default),
    restRatio: String(p.restRatio.default),
    maxMinutes: p.maxMinutes.default == null ? '' : String(p.maxMinutes.default),
  };
}

function inBounds(raw: string, min: number, max: number): boolean {
  const n = Number(raw);
  return raw.trim() !== '' && Number.isFinite(n) && n >= min && n <= max;
}

/** The pacing to send, or null while any field is out of bounds. */
export function resolvePacing(draft: PacingDraft, policy: RetentionPolicy): RetentionPacing | null {
  const p = policy.pacing;
  if (!inBounds(draft.targetBatchMs, p.targetBatchMs.min, p.targetBatchMs.max)) return null;
  if (!inBounds(draft.maxRowsPerBatch, p.maxRowsPerBatch.min, p.maxRowsPerBatch.max)) return null;
  if (!inBounds(draft.restRatio, p.restRatio.min, p.restRatio.max)) return null;
  if (draft.maxMinutes.trim() !== '' && !inBounds(draft.maxMinutes, p.maxMinutes.min, p.maxMinutes.max)) return null;
  return {
    targetBatchMs: Number(draft.targetBatchMs),
    maxRowsPerBatch: Number(draft.maxRowsPerBatch),
    restRatio: Number(draft.restRatio),
    maxMinutes: clampToBounds(draft.maxMinutes, p.maxMinutes.min, p.maxMinutes.max),
  };
}

function rangeError(raw: string, min: number, max: number, optional = false): string | null {
  if (optional && raw.trim() === '') return null;
  return inBounds(raw, min, max) ? null : `Enter a value from ${min.toLocaleString()} to ${max.toLocaleString()}.`;
}

/** Batch size, batch time, rest, and an optional time limit, each bounded by policy. */
export function PacingControls({ policy, draft, onChange }: {
  policy: RetentionPolicy;
  draft: PacingDraft;
  onChange: (next: PacingDraft) => void;
}) {
  const p = policy.pacing;
  const set = <K extends keyof PacingDraft>(key: K, value: string) => onChange({ ...draft, [key]: value });
  const errors = {
    targetBatchMs: rangeError(draft.targetBatchMs, p.targetBatchMs.min, p.targetBatchMs.max),
    maxRowsPerBatch: rangeError(draft.maxRowsPerBatch, p.maxRowsPerBatch.min, p.maxRowsPerBatch.max),
    restRatio: rangeError(draft.restRatio, p.restRatio.min, p.restRatio.max),
    maxMinutes: rangeError(draft.maxMinutes, p.maxMinutes.min, p.maxMinutes.max, true),
  };

  const field = (key: keyof PacingDraft, step: string, placeholder?: string) => (
    <input
      id={`retention-pacing-${key}`}
      type="number"
      inputMode="decimal"
      step={step}
      value={draft[key]}
      placeholder={placeholder}
      onChange={(e) => set(key, e.target.value)}
      aria-invalid={!!errors[key]}
      aria-describedby={`retention-pacing-${key}-hint${errors[key] ? ` retention-pacing-${key}-error` : ''}`}
      className="input w-48 tabular-nums"
    />
  );

  return (
    <fieldset className="space-y-4">
      <legend className="label mb-2">Pacing</legend>
      <p className="hint mt-0">The defaults are gentle. Batches adapt toward the target time and never exceed the row limit.</p>
      <div className="@container">
        <div className="grid grid-cols-1 @form-cols:grid-cols-2 gap-x-6 gap-y-4">
          <Labeled id="retention-pacing-targetBatchMs" label="Target batch time (ms)" instruction="Aim each transaction at this duration." error={errors.targetBatchMs}>
            {field('targetBatchMs', '50')}
          </Labeled>
          <Labeled id="retention-pacing-maxRowsPerBatch" label="Rows per batch, at most" instruction="Cap rows per transaction, attributes included." error={errors.maxRowsPerBatch}>
            {field('maxRowsPerBatch', '1000')}
          </Labeled>
          <Labeled id="retention-pacing-restRatio" label="Rest between batches" instruction="Rest this many times the last batch's duration." error={errors.restRatio}>
            {field('restRatio', '0.25')}
          </Labeled>
          <Labeled id="retention-pacing-maxMinutes" label="Time limit (minutes)" instruction="Stop after this long. Leave blank to finish the plan." error={errors.maxMinutes}>
            {field('maxMinutes', '1', 'Finish the plan')}
          </Labeled>
        </div>
      </div>
    </fieldset>
  );
}
