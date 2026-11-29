import {
  CADENCE_KINDS,
  MONTH_DAY_MAX,
  WEEKDAYS,
  cadenceToCron,
  describeUtcAndLocal,
  type CadenceDraft,
} from '../cadence';
import { Choice } from '../layout';

/** How often a schedule runs, entered in local time and shown in UTC beside it. */
export function CadencePicker({ draft, offset, onChange }: {
  draft: CadenceDraft;
  offset: number;
  onChange: (next: CadenceDraft) => void;
}) {
  const { cron, error } = cadenceToCron(draft, offset);
  const both = cron ? describeUtcAndLocal(cron, offset) : null;
  const set = <K extends keyof CadenceDraft>(key: K, value: CadenceDraft[K]) => onChange({ ...draft, [key]: value });

  return (
    <div className="space-y-3">
      <p className="label">Cadence <span className="text-status-error" aria-hidden>*</span></p>
      <p className="hint mt-0">Pick how often to run. Enter times in your local clock; schedules run in UTC.</p>
      <Choice id="retention-cadence-kind" label="Cadence" options={CADENCE_KINDS} value={draft.kind} onChange={(k) => set('kind', k)} />

      <div className="flex flex-wrap items-end gap-3">
        {draft.kind === 'hourly' && (
          <label className="text-xs text-text-secondary">
            <span className="block mb-1">Minute past the hour</span>
            <input
              type="number" min={0} max={59} step={1} className="input w-28 tabular-nums"
              value={draft.minute}
              onChange={(e) => set('minute', Number(e.target.value))}
            />
          </label>
        )}
        {draft.kind === 'weekly' && (
          <label className="text-xs text-text-secondary">
            <span className="block mb-1">Day</span>
            <select className="select" value={draft.weekday} onChange={(e) => set('weekday', Number(e.target.value))}>
              {WEEKDAYS.map((d, i) => <option key={d} value={i}>{d}</option>)}
            </select>
          </label>
        )}
        {draft.kind === 'monthly' && (
          <label className="text-xs text-text-secondary">
            <span className="block mb-1">Day of month</span>
            <select className="select" value={draft.monthDay} onChange={(e) => set('monthDay', Number(e.target.value))}>
              {Array.from({ length: MONTH_DAY_MAX }, (_, i) => i + 1).map((d) => <option key={d} value={d}>{d}</option>)}
            </select>
          </label>
        )}
        {(draft.kind === 'daily' || draft.kind === 'weekly' || draft.kind === 'monthly') && (
          <label className="text-xs text-text-secondary">
            <span className="block mb-1">Time, your clock</span>
            <input type="time" className="input w-36 tabular-nums" value={draft.time} onChange={(e) => set('time', e.target.value)} />
          </label>
        )}
        {draft.kind === 'custom' && (
          <label className="text-xs text-text-secondary w-full max-w-sm">
            <span className="block mb-1">Cron, in UTC</span>
            <input
              type="text" className="input font-mono" spellCheck={false} autoComplete="off"
              placeholder="0 2 * * *"
              value={draft.custom}
              onChange={(e) => set('custom', e.target.value)}
            />
          </label>
        )}
      </div>

      {error ? (
        <p role="alert" className="text-2xs text-status-error">{error}</p>
      ) : (
        <p className="text-xs text-text-secondary">
          <span className="font-mono">{cron}</span>
          {both && <span className="ml-2 tabular-nums">{both}</span>}
        </p>
      )}
    </div>
  );
}
