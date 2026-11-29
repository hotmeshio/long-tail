import { useState } from 'react';
import { CalendarClock } from 'lucide-react';
import {
  isActiveSessionStatus,
  type RetentionSession,
  type RetentionSessionCommand,
} from '../../../../api/retention';
import { UserName } from '../../../../components/common/display/UserName';
import { formatCount, formatElapsed } from '../../../../lib/format';
import { formatInstant, percentOf } from './helpers';
import { Band, Fact, Facts } from './layout';
import { SESSION_STATUS_STYLE, SessionStatusChip, describePauseReason } from './status';
import { describeTargetCutoff, summarizeScope } from './summary';

const REQUESTED_COMMAND_COPY: Record<RetentionSessionCommand, string> = {
  pause: 'Pause requested. The current batch finishes first.',
  resume: 'Resume requested.',
  cancel: 'Cancel requested. The current batch finishes first.',
};

function TargetProgress({ session }: { session: RetentionSession }) {
  return (
    <div className="space-y-3">
      {session.targets.map((t) => (
        <div key={t.target}>
          <div className="flex flex-wrap justify-between gap-2 text-xs mb-1">
            <span className="text-text-secondary">{describeTargetCutoff(t.target, t.before)}</span>
            <span className="tabular-nums text-text-primary">
              {formatCount(t.deleted)} / {formatCount(t.planned)} · {t.status}
            </span>
          </div>
          <div
            role="progressbar"
            aria-label={`${describeTargetCutoff(t.target, t.before)} progress`}
            aria-valuemin={0}
            aria-valuemax={t.planned}
            aria-valuenow={t.deleted}
            className="h-1.5 rounded-full bg-accent/15 overflow-hidden"
          >
            <div className="h-full bg-accent rounded-full transition-[width] duration-300" style={{ width: `${percentOf(t.deleted, t.planned)}%` }} />
          </div>
        </div>
      ))}
    </div>
  );
}

function Guardrails({ session }: { session: RetentionSession }) {
  if (session.guardrails.length === 0) return null;
  return (
    <div>
      <p className="label">Guardrails</p>
      <ul className="mt-1 divide-y divide-surface-border/40 text-xs">
        {session.guardrails.map((g) => (
          <li key={g.key} className="flex flex-wrap justify-between gap-2 py-1.5">
            <span className="inline-flex items-center gap-2 text-text-secondary">
              <span className={`w-2.5 h-2.5 rounded-full dot-ring ${g.tripped ? 'bg-status-pending-graphic' : 'bg-status-success-graphic'}`} aria-hidden />
              {g.label}
            </span>
            <span className={`tabular-nums ${g.tripped ? 'text-status-warning' : 'text-text-primary'}`}>
              {g.tripped ? 'Tripped' : 'Clear'}
              {g.value != null && ` · ${formatCount(g.value)}`}
              {g.limit != null && ` of ${formatCount(g.limit)}`}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** A session's progress, guardrails, and controls while it runs; its result once it ends. */
export function SessionMonitor({ session, onCommand, commanding, commandError, onSchedule, onNewCleanup }: {
  session: RetentionSession;
  onCommand: (command: RetentionSessionCommand) => void;
  commanding: boolean;
  commandError: string | null;
  onSchedule?: () => void;
  onNewCleanup?: () => void;
}) {
  const [confirmCancel, setConfirmCancel] = useState(false);
  const active = isActiveSessionStatus(session.status);
  const style = SESSION_STATUS_STYLE[session.status];
  const pause = describePauseReason(session.pauseReason);

  return (
    <Band title={active ? 'Session in progress' : 'Session result'} tone={style.tone} aside={<SessionStatusChip status={session.status} />}>
      <div className="space-y-6" aria-live="polite">
        <div>
          <p className="text-4xl font-light tabular-nums text-text-primary">
            {formatCount(session.totals.deleted)}
            <span className="text-lg text-text-tertiary"> / {formatCount(session.totals.planned)}</span>
          </p>
          <p className="text-xs text-text-secondary">
            rows deleted from <span className="font-mono">{session.appId}</span>
            {session.totals.attributesDeleted > 0 && <> · {formatCount(session.totals.attributesDeleted)} attribute rows</>}
            {session.scope.length > 0 && <> · {summarizeScope(session.scope)}</>}
          </p>
        </div>

        <TargetProgress session={session} />

        {session.requestedCommand && active && (
          <p className="text-xs text-text-secondary">{REQUESTED_COMMAND_COPY[session.requestedCommand]}</p>
        )}
        {session.status === 'paused' && pause && <p className="text-xs text-status-warning">Paused: {pause}</p>}
        {session.status === 'skipped' && pause && <p className="text-xs text-text-secondary">Skipped: {pause}</p>}
        {session.status === 'interrupted' && (
          <p className="text-xs text-status-error">
            The app instance running this session stopped. {session.resumable ? 'Resume to continue from the last committed batch.' : ''}
          </p>
        )}
        {session.error && <p role="alert" className="text-xs text-status-error">{session.error}</p>}

        <Facts>
          <Fact label="Rate">{formatCount(Math.round(session.rate.rowsPerSecond))} rows/s</Fact>
          <Fact label="Batch size">{formatCount(session.rate.batchSize)}</Fact>
          <Fact label="Last batch">{formatCount(Math.round(session.rate.lastBatchMs))} ms</Fact>
          <Fact label="Batches">{formatCount(session.totals.batches)}</Fact>
          <Fact label="Started by"><UserName userId={session.startedBy} /></Fact>
          <Fact label="Started">{formatInstant(session.startedAt)}</Fact>
          <Fact label="Elapsed">{formatElapsed(session.startedAt, session.finishedAt)}</Fact>
          <Fact label="Kind">{session.kind === 'scheduled' ? 'Scheduled' : 'Manual'}</Fact>
        </Facts>

        <Guardrails session={session} />

        {commandError && <p role="alert" className="text-xs text-status-error">{commandError}</p>}

        {active && (confirmCancel ? (
          <div className="flex flex-wrap items-center gap-3 border-l-2 border-status-error/70 pl-3 py-1">
            <p className="text-xs text-text-secondary">Cancel the session? The current batch finishes, then it stops. Deleted rows stay deleted.</p>
            <button type="button" className="btn-secondary" onClick={() => setConfirmCancel(false)}>Keep running</button>
            <button
              type="button"
              disabled={commanding}
              onClick={() => { setConfirmCancel(false); onCommand('cancel'); }}
              className="px-4 py-2.5 bg-status-error text-text-inverse text-sm font-medium hover:opacity-90 disabled:opacity-40"
              style={{ borderRadius: 'var(--lt-radius-field)' }}
            >
              Cancel session
            </button>
          </div>
        ) : (
          <div className="flex flex-wrap gap-3">
            {session.status === 'running' && (
              <button type="button" className="btn-secondary" disabled={commanding} onClick={() => onCommand('pause')}>Pause</button>
            )}
            {session.status === 'paused' && (
              <button type="button" className="btn-primary" disabled={commanding} onClick={() => onCommand('resume')}>Resume</button>
            )}
            {session.status !== 'cancelling' && (
              <button type="button" className="btn-ghost" disabled={commanding} onClick={() => setConfirmCancel(true)}>Cancel…</button>
            )}
          </div>
        ))}

        {!active && (
          <div className="flex flex-wrap items-center gap-3">
            {session.resumable && (
              <button type="button" className="btn-primary" disabled={commanding} onClick={() => onCommand('resume')}>Resume</button>
            )}
            {onSchedule && session.scope.length > 0 && (
              <button type="button" className="btn-primary inline-flex items-center gap-1.5" onClick={onSchedule}>
                <CalendarClock className="w-4 h-4" strokeWidth={1.5} aria-hidden />
                Schedule this
              </button>
            )}
            {onNewCleanup && <button type="button" className="btn-secondary" onClick={onNewCleanup}>Start another cleanup</button>}
          </div>
        )}
      </div>
    </Band>
  );
}
