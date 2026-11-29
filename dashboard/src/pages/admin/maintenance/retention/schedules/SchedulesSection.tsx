import { useState } from 'react';
import { Pencil, Play, Trash2 } from 'lucide-react';
import {
  useDeleteRetentionSchedule,
  useRetentionSchedules,
  useRunRetentionSchedule,
  useUpdateRetentionSchedule,
  type RetentionPolicy,
  type RetentionSchedule,
} from '../../../../../api/retention';
import { ConfirmDeleteModal } from '../../../../../components/common/modal/ConfirmDeleteModal';
import { describeUtcAndLocal, localOffsetMinutes } from '../cadence';
import { formatInstant } from '../helpers';
import { SessionStatusChip } from '../status';
import { summarizeScope } from '../summary';
import { EnableScheduleDialog } from './EnableScheduleDialog';

const ICON_BUTTON = 'icon-link p-1.5 rounded-md hover:bg-surface-hover disabled:opacity-40';

/** On/off as a switch; turning on asks the parent for the confirm dialog. */
function EnabledSwitch({ schedule, onToggle, busy }: { schedule: RetentionSchedule; onToggle: () => void; busy: boolean }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={schedule.enabled}
      aria-label={`${schedule.enabled ? 'Turn off' : 'Turn on'} ${schedule.name}`}
      disabled={busy}
      onClick={onToggle}
      className={`relative w-9 h-5 rounded-full transition-colors shrink-0 ${schedule.enabled ? 'bg-accent' : 'bg-surface-border'} disabled:opacity-40`}
    >
      <span className={`absolute top-0.5 w-4 h-4 rounded-full bg-surface transition-[left] ${schedule.enabled ? 'left-[18px]' : 'left-0.5'}`} aria-hidden />
    </button>
  );
}

/** Recurring cleanups: cadence, next run, last result, and controls for each. */
export function SchedulesSection({ policy, onEdit, onOpenSession, onRunStarted }: {
  policy: RetentionPolicy;
  onEdit: (schedule: RetentionSchedule) => void;
  onOpenSession: (sessionId: string) => void;
  onRunStarted: () => void;
}) {
  const { data, isLoading, error } = useRetentionSchedules();
  const update = useUpdateRetentionSchedule();
  const run = useRunRetentionSchedule();
  const remove = useDeleteRetentionSchedule();
  const [enabling, setEnabling] = useState<RetentionSchedule | null>(null);
  const [running, setRunning] = useState<RetentionSchedule | null>(null);
  const [deleting, setDeleting] = useState<RetentionSchedule | null>(null);
  const offset = localOffsetMinutes();

  if (isLoading) return <p className="text-sm text-text-tertiary">Loading schedules…</p>;
  if (error) return <p role="alert" className="text-sm text-status-error">{(error as Error).message}</p>;
  const schedules = data?.schedules ?? [];

  const toggle = (s: RetentionSchedule) => {
    if (s.enabled) update.mutate({ id: s.id, patch: { enabled: false } });
    else setEnabling(s);
  };

  return (
    <div className="space-y-4 animate-page-enter">
      {schedules.length === 0 ? (
        <div className="py-10 text-center space-y-1">
          <p className="text-sm text-text-secondary">Schedules start from a finished session.</p>
          <p className="text-xs text-text-tertiary">Open History and pick the clock on any session to repeat its scope on a cadence.</p>
        </div>
      ) : (
        <ul className="@container divide-y divide-surface-border/60" aria-label="Schedules">
          {schedules.map((s) => {
            const both = describeUtcAndLocal(s.cron, offset);
            const autoOff = !s.enabled && s.consecutiveFailures >= policy.schedules.failureLimit;
            return (
              <li key={s.id} className="py-4 grid grid-cols-1 @table:grid-cols-[minmax(0,2fr)_minmax(0,1.4fr)_minmax(0,1fr)_auto] gap-x-6 gap-y-2 items-center">
                <div className="min-w-0">
                  <p className="text-sm text-text-primary truncate" title={s.name}>{s.name}</p>
                  <p className="text-xs text-text-secondary truncate" title={summarizeScope(s.scope)}>
                    {summarizeScope(s.scope)} · <span className="font-mono">{s.appId}</span> · up to {s.maxRowsPerRun.toLocaleString()} rows a run
                  </p>
                  {autoOff && (
                    <p className="text-2xs text-status-warning mt-0.5">Turned off after {s.consecutiveFailures} failed runs in a row.</p>
                  )}
                </div>
                <div className="min-w-0 text-xs">
                  <p className="text-text-primary truncate" title={s.cron}>{s.cadence}</p>
                  {both && <p className="text-text-tertiary tabular-nums truncate">{both}</p>}
                  <p className="text-text-secondary">
                    {s.enabled && s.nextRunAt ? <>Next {formatInstant(s.nextRunAt)}</> : 'Off'}
                  </p>
                </div>
                <div className="min-w-0 text-xs">
                  {s.lastSessionId && s.lastStatus ? (
                    <button type="button" className="text-left hover:underline" onClick={() => onOpenSession(s.lastSessionId!)}>
                      <SessionStatusChip status={s.lastStatus} />
                      {s.lastRunAt && <span className="block text-text-tertiary">{formatInstant(s.lastRunAt)}</span>}
                    </button>
                  ) : (
                    <span className="text-text-tertiary">First run pending</span>
                  )}
                </div>
                <div className="flex items-center gap-1 justify-start @table:justify-end">
                  <EnabledSwitch schedule={s} busy={update.isPending} onToggle={() => toggle(s)} />
                  <button type="button" className={ICON_BUTTON} aria-label={`Run ${s.name} now`} title="Run now" onClick={() => setRunning(s)}>
                    <Play className="w-4 h-4" strokeWidth={1.5} />
                  </button>
                  <button type="button" className={ICON_BUTTON} aria-label={`Edit ${s.name}`} title="Edit" onClick={() => onEdit(s)}>
                    <Pencil className="w-4 h-4" strokeWidth={1.5} />
                  </button>
                  <button type="button" className={ICON_BUTTON} aria-label={`Delete ${s.name}`} title="Delete" onClick={() => setDeleting(s)}>
                    <Trash2 className="w-4 h-4" strokeWidth={1.5} />
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {update.error && <p role="alert" className="text-xs text-status-error">{update.error.message}</p>}
      {enabling && <EnableScheduleDialog schedule={enabling} onClose={() => setEnabling(null)} />}
      <ConfirmDeleteModal
        open={!!running}
        onClose={() => { setRunning(null); run.reset(); }}
        onConfirm={() => running && run.mutate(running.id, { onSuccess: () => { setRunning(null); onRunStarted(); } })}
        title={`Run ${running?.name ?? ''} now`}
        description="Plan the scope as of now and delete up to the per-run cap, oldest first. One session runs at a time."
        isPending={run.isPending}
        error={run.error}
        confirmLabel="Run now"
        pendingLabel="Starting…"
      />
      <ConfirmDeleteModal
        open={!!deleting}
        onClose={() => { setDeleting(null); remove.reset(); }}
        onConfirm={() => deleting && remove.mutate(deleting.id, { onSuccess: () => setDeleting(null) })}
        title={`Delete ${deleting?.name ?? ''}`}
        description="Remove the schedule. Its past sessions stay in History."
        isPending={remove.isPending}
        error={remove.error}
      />
    </div>
  );
}
