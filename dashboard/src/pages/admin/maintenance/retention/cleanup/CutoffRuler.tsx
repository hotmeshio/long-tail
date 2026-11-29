import { useState } from 'react';
import { formatCount } from '../../../../../lib/format';
import { DAY_MS, TARGET_NOUN } from '../helpers';
import { formatDay } from '../summary';

/** Where the deleted window and the kept window sit on one time axis. */
export interface RulerModel {
  start: number;
  cutoff: number;
  floor: number;
  end: number;
}

/** Positions for the ruler; the axis always shows some deleted window, even an empty one. */
export function rulerModel(oldest: string | null, before: string, asOf: string, floorDays: number): RulerModel {
  const cutoff = new Date(before).getTime();
  const end = new Date(asOf).getTime();
  const floor = end - floorDays * DAY_MS;
  const span = Math.max(DAY_MS, (end - cutoff) * 0.2);
  const first = oldest ? new Date(oldest).getTime() : cutoff - span;
  const start = Math.min(first, cutoff - span / 4);
  return { start, cutoff, floor, end };
}

const pct = (m: RulerModel, t: number) => ((t - m.start) / (m.end - m.start)) * 100;

type Segment = 'deleted' | 'kept';

/** A time axis split at the cutoff, with the floor marked; facts repeat as text below. */
export function CutoffRuler({ target, oldest, before, asOf, floorDays, eligible, kept }: {
  target: keyof typeof TARGET_NOUN;
  oldest: string | null;
  before: string;
  asOf: string;
  floorDays: number;
  eligible: number;
  kept: number;
}) {
  const [hover, setHover] = useState<Segment | null>(null);
  const m = rulerModel(oldest, before, asOf, floorDays);
  const cutoffAt = pct(m, m.cutoff);
  const floorAt = pct(m, m.floor);
  const noun = TARGET_NOUN[target];
  const readout: Record<Segment, string> = {
    deleted: `${formatCount(eligible)} ${noun} deleted, ${oldest ? `from ${formatDay(oldest)} ` : ''}up to ${formatDay(before)}`,
    kept: `${formatCount(kept)} rows kept, from ${formatDay(before)} to now`,
  };

  const segment = (key: Segment, left: number, width: number, fill: string) => (
    <div
      role="img"
      tabIndex={0}
      aria-label={readout[key]}
      onMouseEnter={() => setHover(key)}
      onFocus={() => setHover(key)}
      onBlur={() => setHover(null)}
      className={`absolute inset-y-0 rounded focus:outline-none focus-visible:ring-1 focus-visible:ring-accent transition-opacity ${fill} ${
        hover && hover !== key ? 'opacity-50' : ''
      }`}
      style={{ left: `${left}%`, width: `calc(${width}% - 2px)` }}
    />
  );

  return (
    <figure className="space-y-1.5" aria-label={`${noun} cutoff`}>
      <div className="h-5 text-2xs text-text-secondary tabular-nums" aria-live="polite">
        {hover ? readout[hover] : ''}
      </div>
      <div className="relative h-3" onMouseLeave={() => setHover(null)}>
        {segment('deleted', 0, cutoffAt, 'bg-accent')}
        {segment('kept', cutoffAt, 100 - cutoffAt, 'bg-accent/15')}
        <span
          aria-hidden
          className="absolute -top-1 -bottom-1 w-px bg-text-tertiary"
          style={{ left: `${floorAt}%` }}
          title={`This deployment's minimum retention: ${floorDays} days`}
        />
      </div>
      <div className="relative h-4 text-2xs text-text-tertiary tabular-nums">
        <span className="absolute left-0">{oldest ? formatDay(oldest) : ''}</span>
        <span className="absolute -translate-x-1/2 text-text-secondary" style={{ left: `${Math.min(80, Math.max(20, cutoffAt))}%` }}>
          Cutoff {formatDay(before)}
        </span>
        <span className="absolute right-0">Now</span>
      </div>
      <figcaption className="text-2xs text-text-tertiary">
        The line marks this deployment's {floorDays}-day minimum. Rows to its right are always kept.
      </figcaption>
    </figure>
  );
}
