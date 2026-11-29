import { useEffect, useMemo, useState } from 'react';
import {
  useCreateRetentionSchedule,
  useRetentionSchedulePreview,
  useUpdateRetentionSchedule,
  type RetentionPolicy,
  type RetentionSchedule,
  type RetentionSession,
} from '../../../../../api/retention';
import { Modal } from '../../../../../components/common/modal/Modal';
import { useDebouncedValue } from '../../../../../hooks/useDebouncedValue';
import { formatCount } from '../../../../../lib/format';
import { localOffsetMinutes } from '../cadence';
import { confirmMatches, formatInstant } from '../helpers';
import { Disclosure, Labeled } from '../layout';
import { PacingControls } from '../PacingControls';
import { CadencePicker } from './CadencePicker';
import { ScopeAgesEditor } from './ScopeAgesEditor';
import { draftFromSchedule, draftFromSession, draftToBody, type ScheduleBody, type ScheduleDraft } from './schedule-draft';

export type ScheduleDialogTarget =
  | { kind: 'create'; session: RetentionSession }
  | { kind: 'edit'; schedule: RetentionSchedule };

const PREVIEW_DEBOUNCE_MS = 400;

function initialDraft(target: ScheduleDialogTarget, policy: RetentionPolicy, offset: number): ScheduleDraft {
  return target.kind === 'create' ? draftFromSession(target.session, policy) : draftFromSchedule(target.schedule, policy, offset);
}

/** Create or edit a recurring cleanup, previewed by the server and confirmed by a typed phrase. */
export function ScheduleDialog({ target, policy, onClose, onSaved }: {
  target: ScheduleDialogTarget;
  policy: RetentionPolicy;
  onClose: () => void;
  onSaved?: (schedule: RetentionSchedule) => void;
}) {
  const offset = useMemo(() => localOffsetMinutes(), []);
  const [draft, setDraft] = useState<ScheduleDraft>(() => initialDraft(target, policy, offset));
  const [phrase, setPhrase] = useState('');
  const create = useCreateRetentionSchedule();
  const update = useUpdateRetentionSchedule();
  const saving = create.isPending || update.isPending;
  const saveError = create.error ?? update.error;

  const sessionId = target.kind === 'create' ? target.session.id : undefined;
  const { body, problems } = draftToBody(draft, policy, offset, sessionId);
  const debouncedKey = useDebouncedValue(body ? JSON.stringify(body) : null, PREVIEW_DEBOUNCE_MS);
  const debouncedBody = useMemo<ScheduleBody | null>(() => (debouncedKey ? JSON.parse(debouncedKey) : null), [debouncedKey]);
  const preview = useRetentionSchedulePreview(debouncedBody);
  const current = preview.data && debouncedKey === (body ? JSON.stringify(body) : null) ? preview.data : null;
  const allProblems = [...problems, ...(current?.problems ?? [])];

  useEffect(() => setPhrase(''), [current?.confirmPhrase]);

  const ready = !!body && !!current && current.problems.length === 0 && confirmMatches(phrase, current.confirmPhrase) && !saving;
  const set = <K extends keyof ScheduleDraft>(key: K, value: ScheduleDraft[K]) => setDraft((d) => ({ ...d, [key]: value }));

  const save = () => {
    if (!ready || !body) return;
    const done = ({ schedule }: { schedule: RetentionSchedule }) => { onSaved?.(schedule); onClose(); };
    if (target.kind === 'create') {
      create.mutate({ ...body, confirm: phrase }, { onSuccess: done });
    } else {
      const { name, scope, cron, maxRowsPerRun, pacing } = body;
      update.mutate({ id: target.schedule.id, patch: { name, scope, cron, maxRowsPerRun, pacing, confirm: phrase } }, { onSuccess: done });
    }
  };

  const capBounds = policy.schedules.maxRowsPerRun;

  return (
    <Modal open onClose={onClose} title={target.kind === 'create' ? 'Run this on a cadence' : 'Edit schedule'} maxWidth="max-w-2xl" closeOnBackdrop={false}>
      <form className="space-y-6" onSubmit={(e) => { e.preventDefault(); save(); }}>
        <Labeled id="retention-schedule-name" label="Name" instruction="Name the schedule so the history reads clearly.">
          <input
            id="retention-schedule-name" type="text" className="input" autoComplete="off"
            aria-describedby="retention-schedule-name-hint"
            value={draft.name}
            onChange={(e) => set('name', e.target.value)}
          />
        </Labeled>

        <ScopeAgesEditor scope={draft.scope} policy={policy} onChange={(scope) => set('scope', scope)} />

        <CadencePicker draft={draft.cadence} offset={offset} onChange={(cadence) => set('cadence', cadence)} />

        <Labeled
          id="retention-schedule-cap"
          label="Rows per run, at most"
          instruction={`Each run deletes the oldest rows first and stops at this cap; the next run continues. From ${formatCount(capBounds.min)} to ${formatCount(capBounds.max)}.`}
        >
          <input
            id="retention-schedule-cap" type="number" step={1000} min={capBounds.min} max={capBounds.max}
            className="input w-48 tabular-nums"
            aria-describedby="retention-schedule-cap-hint"
            value={draft.maxRowsPerRun}
            onChange={(e) => set('maxRowsPerRun', e.target.value)}
          />
        </Labeled>

        <Disclosure summary="Pacing: gentle defaults, adjustable">
          <PacingControls policy={policy} draft={draft.pacing} onChange={(pacing) => set('pacing', pacing)} />
        </Disclosure>

        <div className="border-l-2 border-accent/30 pl-3 space-y-1.5" aria-live="polite">
          <p className="label">Preview</p>
          {allProblems.length > 0 ? (
            <ul className="text-2xs text-status-error space-y-0.5">
              {allProblems.map((p) => <li key={p}>{p}</li>)}
            </ul>
          ) : current ? (
            <>
              <p className="text-sm text-text-primary">{current.cadence}</p>
              <p className="text-xs text-text-secondary">Next runs, your time:</p>
              <ul className="text-xs text-text-secondary tabular-nums">
                {current.nextRuns.slice(0, 3).map((r) => <li key={r}>{formatInstant(r)}</li>)}
              </ul>
            </>
          ) : (
            <p className="text-xs text-text-tertiary">{preview.error ? (preview.error as Error).message : 'Reading the schedule…'}</p>
          )}
        </div>

        <div>
          <label htmlFor="retention-schedule-confirm" className="label">
            Confirmation <span className="text-status-error" aria-hidden>*</span>
          </label>
          <p id="retention-schedule-confirm-hint" className="hint mt-0 mb-1.5">
            {current && current.problems.length === 0
              ? <>Type <span className="font-mono text-text-primary select-all">{current.confirmPhrase}</span> to save. Each run deletes for good.</>
              : 'The phrase to type appears once the preview is ready.'}
          </p>
          <input
            id="retention-schedule-confirm" type="text" autoComplete="off" spellCheck={false} required
            className="input font-mono"
            aria-describedby="retention-schedule-confirm-hint"
            value={phrase}
            onChange={(e) => setPhrase(e.target.value)}
            disabled={!current || current.problems.length > 0}
          />
        </div>

        {saveError && <p role="alert" className="text-xs text-status-error">{saveError.message}</p>}

        <div className="flex justify-end gap-3">
          <button type="button" onClick={onClose} className="btn-secondary">Close</button>
          <button type="submit" className="btn-primary" disabled={!ready}>
            {saving ? 'Saving…' : target.kind === 'create' ? 'Save schedule' : 'Save changes'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
