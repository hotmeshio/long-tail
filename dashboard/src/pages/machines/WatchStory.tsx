import { Fragment, useState, type ReactNode } from 'react';
import {
  Activity, BellRing, Braces, CircleCheck, Equal, ListTree, PanelRightOpen, Play, Send, Sigma, Timer, TrendingUp, Wifi, WifiOff, Zap,
  type LucideIcon,
} from 'lucide-react';
import type { LTEscalationRecord } from '../../api/types';
import { JsonViewer } from '../../components/common/data/JsonViewer';
import { CountdownTimer } from '../../components/common/display/CountdownTimer';
import { DateValue } from '../../components/common/display/DateValue';
import { ElapsedCell } from '../../components/common/display/ElapsedCell';
import { Band } from '../../components/common/layout/Band';
import { SectionLabel } from '../../components/common/layout/SectionLabel';
import { MACHINE_STATE_FACET } from './MachineStrip';
import { clauseKind, deadlineOf, endingOf, eventKind, keptOf, trackedOf, type Clause, type ClauseKind } from './watch-story';
import { watchItemsOf, watchSpecOf, watchValuesOf, type WatchItem } from './watch-row';

const text = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);
const ICON_LINK = 'inline-flex items-center gap-1 text-2xs icon-link';
/** The item the gateway adds first: the machine as it stood when the state was entered. */
const SEED_ITEM = 'seed';
/** How many of the newest items the story shows; Details lists the rest. */
const LATEST_ITEMS = 3;

const KIND_ICON: Record<ClauseKind, LucideIcon> = {
  job: Play, alarm: BellRing, offline: WifiOff, online: Wifi, ready: CircleCheck, timer: Timer,
  count: Sigma, progress: TrendingUp, event: Zap, state: Equal, group: ListTree,
};

function KindIcon({ kind }: { kind: ClauseKind }) {
  const Icon = KIND_ICON[kind];
  return (
    <span className="w-7 h-7 rounded-full bg-surface border border-surface-border text-text-secondary flex items-center justify-center shrink-0" aria-hidden>
      <Icon className="w-3.5 h-3.5" strokeWidth={1.5} />
    </span>
  );
}

/** One row: an icon, a sentence, and a detail line beneath it. */
function StoryRow({ kind, children, detail }: { kind: ClauseKind; children: ReactNode; detail?: ReactNode }) {
  return (
    <li className="flex items-start gap-3">
      <KindIcon kind={kind} />
      <div className="min-w-0 pt-0.5">
        <p className="text-sm text-text-primary first-letter:uppercase">{children}</p>
        {detail && <p className="text-2xs text-text-tertiary mt-0.5">{detail}</p>}
      </div>
    </li>
  );
}

function ClauseRows({ clauses, openedAt }: { clauses: Clause[]; openedAt: string }) {
  return (
    <ul className="space-y-4">
      {clauses.map((c, i) => {
        const deadline = deadlineOf(c.code, openedAt);
        return (
          <Fragment key={`${c.code}-${i}`}>
            <StoryRow
              kind={clauseKind(c.code)}
              detail={(
                <>
                  <code className="font-mono">{c.code}</code>
                  {deadline && <> · fires in <CountdownTimer until={deadline} /></>}
                </>
              )}
            >
              {c.text}
            </StoryRow>
            {c.clauses && <li className="pl-10"><ClauseRows clauses={c.clauses} openedAt={openedAt} /></li>}
          </Fragment>
        );
      })}
    </ul>
  );
}

function Part({ label, children }: { label: ReactNode; children: ReactNode }) {
  return (
    <div>
      <SectionLabel className="mb-3">{label}</SectionLabel>
      {children}
    </div>
  );
}

/** The machine on entry, in a few words. */
function seedLine(payload: Record<string, unknown>): string {
  const alarms = Array.isArray(payload.alarms) ? payload.alarms.length : 0;
  const parts = [
    payload.online === false ? 'offline' : 'online',
    alarms ? `${alarms} alarm${alarms === 1 ? '' : 's'} open` : 'no alarms',
    payload.ready === true ? 'ready' : payload.ready === false ? 'not ready' : null,
    text(payload.lastEvent) ? `last job event ${String(payload.lastEvent)}` : null,
  ];
  return parts.filter(Boolean).join(' · ');
}

function ItemRow({ item }: { item: WatchItem }) {
  const seed = item.key === SEED_ITEM;
  const kind: ClauseKind = seed ? 'online' : eventKind(item.key.split(':')[0]);
  return (
    <StoryRow kind={kind} detail={item.at && <DateValue date={item.at} format="relative" className="!text-inherit" />}>
      {seed ? <>On entry: {seedLine(item.payload)}</> : <code className="font-mono text-xs">{item.key}</code>}
    </StoryRow>
  );
}

/** The twin's current state: how long it has held, the transitions out of it, and the events recorded in it. */
export function WatchStory({ watch, onOpen, onCommand }: {
  watch: LTEscalationRecord;
  onOpen: (r: LTEscalationRecord) => void;
  onCommand?: () => void;
}) {
  const [raw, setRaw] = useState(false);
  const md = (watch.metadata ?? {}) as Record<string, unknown>;
  const spec = watchSpecOf(watch);
  const state = watch.subtype ?? 'watching';
  const ending = endingOf(spec.until);
  const kept = keptOf(spec.take);
  const tracked = trackedOf(spec.aggregate);
  const values = watchValuesOf(watch) ?? {};
  const untracked = Object.keys(values).filter((k) => !tracked.some((t) => t.name === k));
  const items = watchItemsOf(watch);
  const count = typeof md.accumulate_count === 'number' ? md.accumulate_count : items.length;
  const plate = text(md.plateId);
  const serial = text(md.serialNumber);
  const keeps = kept.length > 0 || tracked.length > 0 || untracked.length > 0 || items.length > 0;
  return (
    <div className="space-y-6">
      <Band
        title="Current state"
        aside={(
          <span className="flex items-center gap-3">
            {onCommand && (
              <button type="button" onClick={onCommand} className={ICON_LINK}>
                <Send className="w-3.5 h-3.5" strokeWidth={1.5} />
                Send a command
              </button>
            )}
            <button type="button" onClick={() => setRaw((v) => !v)} aria-pressed={raw} className={ICON_LINK}>
              <Braces className="w-3.5 h-3.5" strokeWidth={1.5} />
              {raw ? 'Hide spec' : 'Spec JSON'}
            </button>
            <button type="button" onClick={() => onOpen(watch)} className={ICON_LINK}>
              <PanelRightOpen className="w-3.5 h-3.5" strokeWidth={1.5} />
              Details
            </button>
          </span>
        )}
      >
        <div className="space-y-8">
          <div className="flex items-start gap-3" data-testid="watch-headline">
            <span className="w-9 h-9 rounded-full bg-accent/10 text-accent flex items-center justify-center shrink-0" aria-hidden>
              <Activity className="w-4 h-4" strokeWidth={1.75} />
            </span>
            <div className="min-w-0">
              <p className="text-lg text-text-primary leading-tight">
                <span className="font-mono text-accent">{state}</span>
                {plate && <span className="text-sm text-text-secondary"> · plate <span className="font-mono">{plate}</span></span>}
              </p>
              <p className="text-xs text-text-secondary mt-1 flex items-center gap-1.5">
                <Timer className="w-3.5 h-3.5 text-text-tertiary" strokeWidth={1.5} aria-hidden />
                Time in state <ElapsedCell startDate={watch.created_at} isLive />
              </p>
              <p className="text-2xs text-text-tertiary mt-1">
                Entered <DateValue date={watch.created_at} format="relative" className="!text-inherit" />
                {watch.workflow_id && <> · twin <span className="font-mono">{watch.workflow_id}</span></>}
                {serial && <> · serial <span className="font-mono">{serial}</span></>}
              </p>
            </div>
          </div>

          {ending && (
            <Part label={`Transitions when ${ending.mode === 'any' ? 'any' : 'all'} of`}>
              <ClauseRows clauses={ending.clauses} openedAt={watch.created_at} />
            </Part>
          )}

          {raw && <JsonViewer data={spec} label="watch" />}
        </div>
      </Band>

      {keeps && (
        <Band
          title={`Recorded in state · ${count}`}
          aside={count > 0 && (
            <button type="button" onClick={() => onOpen(watch)} className={ICON_LINK}>
              <PanelRightOpen className="w-3.5 h-3.5" strokeWidth={1.5} />
              All events
            </button>
          )}
        >
          <div className="space-y-8">
            {(kept.length > 0 || tracked.length > 0 || untracked.length > 0) && (
              <Part label="Captures">
                <ul className="space-y-4">
                  {kept.map((k) => (
                    <StoryRow
                      key={k.name}
                      kind={eventKind(k.name)}
                      detail={(
                        <>
                          as <code className="font-mono">{k.key}</code>
                          {k.keep.length > 0 && <> · with {k.keep.join(', ')}</>}
                        </>
                      )}
                    >
                      Every <code className="font-mono">{k.name}</code> event{k.step ? `, at each ${k.step}% step` : ''}
                    </StoryRow>
                  ))}
                  {tracked.map((t) => (
                    <StoryRow key={t.name} kind="count" detail={<>{t.reduce} of <code className="font-mono">{t.from}</code></>}>
                      <code className="font-mono">{t.name}</code>
                      {values[t.name] !== undefined && <> is <span className="font-mono">{String(values[t.name])}</span></>}
                    </StoryRow>
                  ))}
                  {untracked.map((k) => (
                    <StoryRow key={k} kind="count">
                      <code className="font-mono">{k}</code> is <span className="font-mono">{String(values[k])}</span>
                    </StoryRow>
                  ))}
                </ul>
              </Part>
            )}

            <Part label="Recent events">
              {items.length
                ? <ul className="space-y-4" aria-label="Recent events">{items.slice(0, LATEST_ITEMS).map((item) => <ItemRow key={item.key} item={item} />)}</ul>
                : <p className="text-xs text-text-tertiary">No events recorded.</p>}
            </Part>
          </div>
        </Band>
      )}
    </div>
  );
}

/** The twin's current state when it is blocked on an escalation a person resolves. */
export function TwinAwaiting({ record, onOpen }: { record: LTEscalationRecord; onOpen: (r: LTEscalationRecord) => void }) {
  const state = String(record.metadata?.[MACHINE_STATE_FACET] ?? '');
  return (
    <Band
      title="Current state"
      aside={(
        <button type="button" onClick={() => onOpen(record)} className={ICON_LINK}>
          <PanelRightOpen className="w-3.5 h-3.5" strokeWidth={1.5} />
          Details
        </button>
      )}
    >
      <div className="space-y-3">
        <p className="text-base text-text-primary">
          <span className="font-mono text-accent">{state}</span>, blocked on <code className="font-mono">{record.type}</code> in{' '}
          <code className="font-mono">{record.role}</code>
        </p>
        <p className="text-xs text-text-primary">{record.description}</p>
        <p className="text-2xs text-text-tertiary">
          Created <DateValue date={record.created_at} format="relative" className="!text-inherit" />
          {record.workflow_id && <> · twin <span className="font-mono">{record.workflow_id}</span></>}. Transitions when it is resolved.
        </p>
      </div>
    </Band>
  );
}
