import type { RetentionAgeUnit, RetentionTargetPolicy } from '../../../../api/retention';
import {
  AGE_PRESETS,
  AGE_UNITS,
  AGE_QUESTION,
  describeScope,
  floorMessage,
  minimumSentence,
  presetInsideMinimum,
  scopeBefore,
  toDateTimeLocal,
  type AgeMode,
  type TargetScope,
} from './helpers';
import { Choice, Chip } from './layout';

const MODE_OPTIONS: Array<{ key: AgeMode; label: string }> = [
  { key: 'age', label: 'Older than' },
  { key: 'date', label: 'Before a date' },
];

/** The age of one target: a relative age or an exact instant, checked against its floor. */
export function AgeControl({ scope, policy, now, onChange }: {
  scope: TargetScope;
  policy: RetentionTargetPolicy;
  now: Date;
  onChange: (next: TargetScope) => void;
}) {
  const id = `retention-age-${scope.target}`;
  const before = scopeBefore(scope, now);
  const error = floorMessage(before, policy, now);
  const describedBy = [`${id}-hint`, error ? `${id}-error` : `${id}-sentence`].join(' ');

  const setMode = (mode: AgeMode) => {
    // Carry the current cutoff across so switching modes keeps the same scope.
    if (mode === 'date' && !scope.date && before) {
      onChange({ ...scope, mode, date: toDateTimeLocal(before) });
      return;
    }
    onChange({ ...scope, mode });
  };

  return (
    <div className="space-y-2.5">
      <label htmlFor={`${id}-amount`} className="label">Age</label>
      <p id={`${id}-hint`} className="hint mt-0">
        {AGE_QUESTION[scope.target]} {minimumSentence(policy)}
      </p>
      <Choice id={`${id}-mode`} label="Age mode" options={MODE_OPTIONS} value={scope.mode} onChange={setMode} />

      {scope.mode === 'age' ? (
        <div className="flex flex-wrap items-center gap-2 min-h-9">
          <input
            id={`${id}-amount`}
            type="number"
            inputMode="numeric"
            min={1}
            step={1}
            value={scope.amount}
            onChange={(e) => onChange({ ...scope, amount: e.target.value })}
            aria-invalid={!!error}
            aria-describedby={describedBy}
            className="input w-28 tabular-nums"
          />
          <select
            aria-label="Age unit"
            value={scope.unit}
            onChange={(e) => onChange({ ...scope, unit: e.target.value as RetentionAgeUnit })}
            className="select"
          >
            {AGE_UNITS.map((u) => <option key={u.value} value={u.value}>{u.label}</option>)}
          </select>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-2 min-h-9">
          <input
            id={`${id}-amount`}
            type="datetime-local"
            value={scope.date}
            max={toDateTimeLocal(now)}
            onChange={(e) => onChange({ ...scope, date: e.target.value })}
            aria-invalid={!!error}
            aria-describedby={describedBy}
            className="input w-64"
          />
        </div>
      )}

      <div className="flex flex-wrap gap-1.5" aria-label="Age presets">
        {AGE_PRESETS.map((p) => (
          <Chip
            key={p.label}
            disabled={presetInsideMinimum(p.amount, p.unit, policy, now)}
            title={presetInsideMinimum(p.amount, p.unit, policy, now) ? minimumSentence(policy) : undefined}
            selected={scope.mode === 'age' && scope.unit === p.unit && Number(scope.amount) === p.amount}
            onClick={() => onChange({ ...scope, mode: 'age', amount: String(p.amount), unit: p.unit })}
          >
            {p.label}
          </Chip>
        ))}
      </div>

      {error ? (
        <p id={`${id}-error`} role="alert" className="text-2xs text-status-error">{error}</p>
      ) : before ? (
        <p id={`${id}-sentence`} className="text-xs text-text-secondary">{describeScope(scope.target, before)}</p>
      ) : (
        <p id={`${id}-sentence`} className="text-xs text-text-tertiary">Enter an age to see the cutoff.</p>
      )}
    </div>
  );
}
