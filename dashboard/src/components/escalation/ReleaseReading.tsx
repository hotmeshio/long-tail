import { JsonViewer } from '../common/data/JsonViewer';
import { DateValue } from '../common/display/DateValue';
import { UserName } from '../common/display/UserName';

/** What a releaser left on the row: their note, proposed answer and evidence. */
export interface ReleaseReadingValue {
  payload?: Record<string, unknown>;
  evidence?: unknown;
  note?: string;
  by?: string;
  at?: string;
}

/** The reading on a row's metadata, or null when it holds none. */
export function readReleaseReading(metadata: Record<string, unknown> | null | undefined): ReleaseReadingValue | null {
  const reading = metadata?.reading;
  if (!reading || typeof reading !== 'object' || Array.isArray(reading)) return null;
  return reading as ReleaseReadingValue;
}

function SectionLabel({ children }: { children: React.ReactNode }) {
  return <p className="text-2xs font-semibold uppercase tracking-widest text-text-tertiary mb-1.5">{children}</p>;
}

export function ReleaseReading({ reading, outcome }: { reading: ReleaseReadingValue; outcome?: unknown }) {
  return (
    <section aria-label="Reading" className="mt-8 pt-4 border-t border-surface-border space-y-4">
      <div>
        <SectionLabel>Reading</SectionLabel>
        <p className="text-xs text-text-secondary">
          {reading.by ? <>Left by <UserName userId={reading.by} /></> : 'Left on release'}
          {reading.at && <> · <DateValue date={reading.at} /></>}
          {typeof outcome === 'string' && <> · {outcome}</>}
        </p>
        {reading.note && <p className="text-sm text-text-primary mt-2 whitespace-pre-wrap">{reading.note}</p>}
      </div>
      {reading.payload && (
        <div>
          <SectionLabel>Proposed</SectionLabel>
          <JsonViewer data={reading.payload} />
        </div>
      )}
      {reading.evidence !== undefined && (
        <div>
          <SectionLabel>Evidence</SectionLabel>
          <JsonViewer data={reading.evidence} />
        </div>
      )}
    </section>
  );
}
