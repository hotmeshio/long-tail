import { useState } from 'react';
import {
  useRetentionSchedulePreview,
  useUpdateRetentionSchedule,
  type RetentionSchedule,
} from '../../../../../api/retention';
import { Modal } from '../../../../../components/common/modal/Modal';
import { confirmMatches, formatInstant } from '../helpers';
import { summarizeScope } from '../summary';

/** Turning a schedule on is a commitment to recurring deletes, so it takes the typed phrase. */
export function EnableScheduleDialog({ schedule, onClose }: { schedule: RetentionSchedule; onClose: () => void }) {
  const [phrase, setPhrase] = useState('');
  const update = useUpdateRetentionSchedule();
  const preview = useRetentionSchedulePreview({
    appId: schedule.appId,
    scope: schedule.scope,
    cron: schedule.cron,
    maxRowsPerRun: schedule.maxRowsPerRun,
    pacing: schedule.pacing,
  });
  const p = preview.data;
  const ready = !!p && p.problems.length === 0 && confirmMatches(phrase, p.confirmPhrase) && !update.isPending;

  return (
    <Modal open onClose={onClose} title={`Turn on ${schedule.name}`} closeOnBackdrop={false}>
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (ready) update.mutate({ id: schedule.id, patch: { enabled: true, confirm: phrase } }, { onSuccess: onClose });
        }}
      >
        <p className="text-sm text-text-secondary">
          {summarizeScope(schedule.scope)} · {schedule.cadence}
          {p?.nextRuns[0] && <> · next {formatInstant(p.nextRuns[0])}</>}
        </p>
        {p && p.problems.length > 0 && (
          <ul className="text-2xs text-status-error space-y-0.5">{p.problems.map((m) => <li key={m}>{m}</li>)}</ul>
        )}
        <div>
          <label htmlFor="retention-enable-confirm" className="label">
            Confirmation <span className="text-status-error" aria-hidden>*</span>
          </label>
          <p id="retention-enable-confirm-hint" className="hint mt-0 mb-1.5">
            {p ? <>Type <span className="font-mono text-text-primary select-all">{p.confirmPhrase}</span> to turn it on.</> : 'Reading the schedule…'}
          </p>
          <input
            id="retention-enable-confirm" type="text" autoComplete="off" spellCheck={false} required
            className="input font-mono" aria-describedby="retention-enable-confirm-hint"
            value={phrase} onChange={(e) => setPhrase(e.target.value)}
          />
        </div>
        {update.error && <p role="alert" className="text-xs text-status-error">{update.error.message}</p>}
        <div className="flex justify-end gap-3">
          <button type="button" className="btn-secondary" onClick={onClose}>Keep it off</button>
          <button type="submit" className="btn-primary" disabled={!ready}>{update.isPending ? 'Turning on…' : 'Turn on'}</button>
        </div>
      </form>
    </Modal>
  );
}
