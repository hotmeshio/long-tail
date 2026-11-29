import type { RetentionAgeUnit, RetentionPolicy, RetentionScopeTarget } from '../../../../../api/retention';
import { AGE_UNITS, TARGET_ORDER, isStreamTarget, minimumSentence } from '../helpers';
import { Choice } from '../layout';
import { scopeFloorProblem } from './schedule-draft';

const DEAD_LETTER_OPTIONS: Array<{ key: 'keep' | 'delete'; label: string }> = [
  { key: 'keep', label: 'Keep dead letters' },
  { key: 'delete', label: 'Delete dead letters too' },
];

/** The relative ages a schedule repeats on every run, each checked against its floor. */
export function ScopeAgesEditor({ scope, policy, onChange }: {
  scope: RetentionScopeTarget[];
  policy: RetentionPolicy;
  onChange: (next: RetentionScopeTarget[]) => void;
}) {
  const ordered = [...scope].sort((a, b) => TARGET_ORDER.indexOf(a.target) - TARGET_ORDER.indexOf(b.target));
  const update = (next: RetentionScopeTarget) => onChange(scope.map((s) => (s.target === next.target ? next : s)));

  return (
    <fieldset className="space-y-3">
      <legend className="label">Scope</legend>
      <p className="hint mt-0">Each run deletes rows older than these ages, measured from the moment it runs.</p>
      <ul className="divide-y divide-surface-border/60">
        {ordered.map((s) => {
          const tp = policy.targets.find((t) => t.target === s.target);
          const id = `retention-schedule-age-${s.target}`;
          const problem = scopeFloorProblem(s, policy);
          return (
            <li key={s.target} className="py-3 space-y-2">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                <label htmlFor={id} className="text-sm text-text-primary w-40 shrink-0">{tp?.label ?? s.target}</label>
                <span className="text-xs text-text-secondary">older than</span>
                <input
                  id={id}
                  type="number" min={1} step={1}
                  className="input w-28 tabular-nums"
                  value={s.olderThan.amount}
                  aria-invalid={!!problem}
                  aria-describedby={`${id}-floor`}
                  onChange={(e) => update({ ...s, olderThan: { ...s.olderThan, amount: Number(e.target.value) } })}
                />
                <select
                  aria-label={`${tp?.label ?? s.target} age unit`}
                  className="select"
                  value={s.olderThan.unit}
                  onChange={(e) => update({ ...s, olderThan: { ...s.olderThan, unit: e.target.value as RetentionAgeUnit } })}
                >
                  {AGE_UNITS.map((u) => <option key={u.value} value={u.value}>{u.label}</option>)}
                </select>
              </div>
              <p id={`${id}-floor`} className={`text-2xs ${problem ? 'text-status-error' : 'text-text-tertiary'}`} role={problem ? 'alert' : undefined}>
                {problem ?? (tp ? minimumSentence(tp) : '')}
              </p>
              {isStreamTarget(s.target) && (
                <Choice
                  id={`${id}-dead`}
                  label={`${tp?.label ?? s.target} dead letters`}
                  options={DEAD_LETTER_OPTIONS}
                  value={s.includeDeadLettered ? 'delete' : 'keep'}
                  onChange={(k) => update({ ...s, includeDeadLettered: k === 'delete' })}
                />
              )}
            </li>
          );
        })}
      </ul>
    </fieldset>
  );
}
