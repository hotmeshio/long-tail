import type { ReactNode } from 'react';

export interface FigureTileProps {
  label: string;
  /** Label for containers narrower than the wall width. */
  short: string;
  /** Label for the tightest containers, below the grp-cols width. */
  tiny: string;
  value: ReactNode;
  /** Value for the tightest containers. Defaults to the value. */
  compactValue?: ReactNode;
  lines: ReactNode[];
  title?: string;
  accent?: boolean;
  warning?: boolean;
}

/**
 * One figure in a strip that always keeps one row. Wide containers show the
 * label, the value and two short lines; narrower ones keep a short label pill
 * and the value, with the lines carried in the title.
 */
export function FigureTile({ label, short, tiny, value, compactValue = value, lines, title, accent = false, warning = false }: FigureTileProps) {
  const frame = accent
    ? 'bg-accent text-text-inverse'
    : warning ? 'border border-status-warning/70 text-text-primary' : 'border border-surface-border text-text-primary';
  const quiet = accent ? 'text-text-inverse/80' : 'text-text-secondary';
  return (
    <div
      title={title}
      className={`min-w-0 rounded-md px-1 py-1.5 @grp-cols:px-1.5 @dict-pairs:px-2.5 @dict-pairs:py-2 @wall:px-4 @wall:py-3 space-y-0.5 @dict-pairs:space-y-1 ${frame}`}
    >
      <p className={`hidden @wall:block text-2xs font-semibold uppercase tracking-widest truncate ${accent ? 'text-text-inverse/80' : 'text-text-tertiary'}`}>
        {label}
      </p>
      <span
        aria-hidden
        className={`@wall:hidden inline-block max-w-full truncate align-top rounded-full px-1 @dict-pairs:px-1.5 py-px text-2xs font-medium ${
          accent ? 'bg-text-inverse/20' : 'bg-surface-sunken text-text-secondary'
        }`}
      >
        {tiny === short ? short : (
          <>
            <span className="hidden @grp-cols:inline">{short}</span>
            <span className="@grp-cols:hidden">{tiny}</span>
          </>
        )}
      </span>
      <p className={`text-xs @grp-cols:text-sm @table:text-base @wall:text-2xl font-light tabular-nums truncate ${warning ? 'text-status-warning' : ''}`}>
        {value === compactValue ? value : (
          <>
            <span className="hidden @grp-cols:inline">{value}</span>
            <span className="@grp-cols:hidden">{compactValue}</span>
          </>
        )}
      </p>
      {lines.map((line, i) => (
        <p key={i} className={`hidden @wall:block text-xs tabular-nums truncate ${quiet}`}>{line}</p>
      ))}
    </div>
  );
}
