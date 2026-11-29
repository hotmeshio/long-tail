import { X } from 'lucide-react';
import {
  useRetentionSession,
  useRetentionSessionCommand,
  type RetentionSession,
} from '../../../../../api/retention';
import { formatCount } from '../../../../../lib/format';
import { KEPT_REASONS, TARGET_NOUN, formatInstant } from '../helpers';
import { SessionMonitor } from '../SessionMonitor';
import { keptTotal } from '../summary';

/** The dry-run findings a session was started from, one line per table. */
function PlanSummary({ session }: { session: RetentionSession }) {
  if (session.summary.length === 0) return null;
  return (
    <div className="space-y-3">
      <p className="label">What the analysis found</p>
      {session.summary.map((t) => {
        const kept = KEPT_REASONS.map((r) => ({ ...r, count: t.protected[r.key] ?? 0 })).filter((r) => r.count > 0);
        return (
          <div key={t.target} className="text-xs space-y-0.5">
            <p className="text-text-primary">
              <span className="tabular-nums">{formatCount(t.eligible)}</span> {TARGET_NOUN[t.target]} before {formatInstant(t.before)}
              {t.attributeRows > 0 && <span className="text-text-secondary"> · {formatCount(t.attributeRows)} attribute rows</span>}
            </p>
            {t.oldest && t.newest && (
              <p className="text-text-tertiary">From {formatInstant(t.oldest)} to {formatInstant(t.newest)}</p>
            )}
            <p className="text-text-tertiary">
              Kept {formatCount(keptTotal(t.protected))}
              {kept.length > 0 && <>: {kept.map((r) => `${r.label.toLowerCase()} ${formatCount(r.count)}`).join(', ')}</>}
            </p>
          </div>
        );
      })}
    </div>
  );
}

/** A session in the side panel: live while it runs, the full record once it ends. */
export function SessionDetails({ sessionId, onClose, onSchedule }: {
  sessionId: string;
  onClose: () => void;
  onSchedule: (session: RetentionSession) => void;
}) {
  const { data, isLoading, error } = useRetentionSession(sessionId);
  const command = useRetentionSessionCommand();
  const session = data?.session;

  return (
    <div className="h-full overflow-y-auto px-4 py-4 space-y-5" aria-label="Session details">
      <div className="flex items-center justify-between gap-3">
        <h2 className="heading-3">Session</h2>
        <button type="button" onClick={onClose} className="icon-link p-1" aria-label="Close session details">
          <X className="w-4 h-4" strokeWidth={1.5} />
        </button>
      </div>
      {isLoading && <p className="text-sm text-text-tertiary">Loading the session…</p>}
      {error && <p role="alert" className="text-sm text-status-error">{(error as Error).message}</p>}
      {session && (
        <>
          <SessionMonitor
            session={session}
            onCommand={(c) => command.mutate({ id: session.id, command: c })}
            commanding={command.isPending}
            commandError={command.error?.message ?? null}
            onSchedule={() => onSchedule(session)}
          />
          <PlanSummary session={session} />
          <p className="text-2xs text-text-tertiary font-mono break-all">
            {session.id} · plan {session.planId}{session.instance ? ` · ${session.instance}` : ''}
          </p>
        </>
      )}
    </div>
  );
}
