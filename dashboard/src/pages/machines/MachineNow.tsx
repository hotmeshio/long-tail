import type { ReactNode } from 'react';
import { PanelRightOpen } from 'lucide-react';
import type { LineSummaryMachine } from '../../api/machines';
import type { LTEscalationRecord } from '../../api/types';
import { DateValue } from '../../components/common/display/DateValue';
import { Band, Fact, Facts } from '../../components/common/layout/Band';
import { CommandForm } from '../lines/CommandForm';
import { aggregateLine } from './history-display';
import { MACHINE_ROW_TYPE } from './history-kinds';
import { RecordList } from './MachineHistory';

/** A watch's `until` as a short line: `on started · is alarm=raised · after 1d`. */
export function untilLine(until: unknown): string {
  if (!until || typeof until !== 'object') return '';
  const u = until as Record<string, unknown>;
  if (Array.isArray(u.any)) return u.any.map(untilLine).filter(Boolean).join(' · ');
  if (Array.isArray(u.all)) return u.all.map(untilLine).filter(Boolean).join(' and ');
  const parts: string[] = [];
  if (u.on) parts.push(`on ${[u.on].flat().join('|')}`);
  if (u.is && typeof u.is === 'object') {
    parts.push(...Object.entries(u.is).map(([k, v]) => `is ${k}=${[v].flat().join('|')}`));
  }
  if (u.after) parts.push(`after ${String(u.after)}`);
  return parts.join(' · ');
}

const text = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);

/** The twin's open watch as a fact sheet. */
function WatchBand({ watch, onOpen }: { watch: LTEscalationRecord; onOpen: (record: LTEscalationRecord) => void }) {
  const md = (watch.metadata ?? {}) as Record<string, unknown>;
  const spec = (md.watch ?? {}) as Record<string, unknown>;
  const kept = aggregateLine(watch);
  const ends = untilLine(spec.until);
  return (
    <Band
      title={<>Watching · <span className="font-mono normal-case">{watch.subtype ?? 'open'}</span></>}
      aside={(
        <button type="button" onClick={() => onOpen(watch)} className="inline-flex items-center gap-1 text-2xs icon-link">
          <PanelRightOpen className="w-3.5 h-3.5" strokeWidth={1.5} />
          Details
        </button>
      )}
    >
      <Facts>
        <Fact label="State"><span className="font-mono">{watch.subtype ?? '—'}</span></Fact>
        <Fact label="Since"><DateValue date={watch.created_at} format="relative" /></Fact>
        <Fact label="Plate"><span className="font-mono">{text(md.plateId) ?? '—'}</span></Fact>
        <Fact label="Serial"><span className="font-mono">{text(md.serialNumber) ?? '—'}</span></Fact>
      </Facts>
      <div className="mt-4 space-y-3">
        <Fact label="Ends">{ends ? <span className="font-mono text-xs">{ends}</span> : '—'}</Fact>
        {kept && <Fact label="Kept"><span className="text-xs">{kept}</span></Fact>}
        <Fact label="Says"><span className="text-xs">{watch.description ?? watch.id}</span></Fact>
      </div>
    </Band>
  );
}

function Empty({ children }: { children: ReactNode }) {
  return <p className="text-xs text-text-tertiary">{children}</p>;
}

/** What the machine is doing now: its twin's watch, the rest it has open, and a command to send it. */
export function NowSection({ open, summary, canAct, siteId, fleetId, onOpen }: {
  open: LTEscalationRecord[];
  summary: LineSummaryMachine | undefined;
  canAct: boolean;
  siteId: string;
  fleetId: string;
  onOpen: (record: LTEscalationRecord) => void;
}) {
  const watch = open.find((r) => r.type === MACHINE_ROW_TYPE.WATCH) ?? null;
  const rest = open.filter((r) => r !== watch);
  return (
    <section aria-label={`Now · ${open.length}`} className="space-y-6 animate-page-enter @container">
      <div className={`grid grid-cols-1 gap-6 ${canAct && summary ? '@wall:grid-cols-2' : ''}`}>
        {watch ? <WatchBand watch={watch} onOpen={onOpen} /> : (
          <Band title="Watching"><Empty>The twin&apos;s watch appears here while a twin watches this machine.</Empty></Band>
        )}
        {canAct && summary && (
          <Band title="Ask">
            <CommandForm siteId={siteId} lineId={fleetId} machine={summary} />
          </Band>
        )}
      </div>
      <Band title={`Open · ${rest.length}`}>
        {rest.length ? <RecordList records={rest} onOpen={onOpen} label="Open escalations" /> : (
          <Empty>Handoffs, commands and holds open on this machine appear here.</Empty>
        )}
      </Band>
    </section>
  );
}
