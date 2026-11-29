import type { RetentionRehearsal, RetentionTargetPolicy, RetentionTargetSurvey } from '../../../../../api/retention';
import { formatCount } from '../../../../../lib/format';
import { KEPT_REASONS, TARGET_NOUN, TARGET_VERB, formatBytes, formatInstant, isStreamTarget } from '../helpers';
import { Disclosure, Fact, Facts } from '../layout';
import { RetentionHistogram } from '../RetentionHistogram';
import { TableStats } from '../TableStats';
import { keptTotal } from '../summary';
import { CutoffRuler } from './CutoffRuler';

/** The target whose table holds every app's rows. */
const SHARED_TABLE_TARGET = 'escalations';

/** The largest groups among the eligible rows. */
function TopList({ label, rows, unnamed }: { label: string; rows: Array<{ entity: string | null; count: number }>; unnamed: string }) {
  if (rows.length === 0) return null;
  return (
    <div>
      <p className="label">{label}</p>
      <ul className="mt-1 divide-y divide-surface-border/40 text-xs">
        {rows.slice(0, 8).map((e) => (
          <li key={e.entity ?? unnamed} className="flex justify-between gap-3 py-1">
            <span className="font-mono text-text-secondary truncate" title={e.entity ?? unnamed}>{e.entity ?? unnamed}</span>
            <span className="tabular-nums text-text-primary">{formatCount(e.count)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** One table in the review: the count, the cutoff ruler, and details on demand. */
export function TargetReview({ survey, policy, rehearsal }: {
  survey: RetentionTargetSurvey;
  policy: RetentionTargetPolicy | undefined;
  rehearsal: RetentionRehearsal | undefined;
}) {
  const noun = TARGET_NOUN[survey.target];
  const verb = TARGET_VERB[survey.target];
  const kept = KEPT_REASONS
    .map((r) => ({ ...r, count: survey.protected[r.key] ?? 0 }))
    .filter((r) => r.count > 0);

  return (
    <section className="space-y-4 py-5 first:pt-0 border-b border-surface-border/60 last:border-b-0" aria-label={policy?.label ?? noun}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1">
        <h3 className="section-h2">{policy?.label ?? survey.target}</h3>
        <p className="text-sm text-text-secondary tabular-nums">
          <span className="text-2xl font-light text-text-primary">{formatCount(survey.eligible)}</span> {noun} to delete
          {survey.attributes && survey.attributes.rows > 0 && <>, with {formatCount(survey.attributes.rows)} attribute rows</>}
        </p>
      </div>

      <CutoffRuler
        target={survey.target}
        oldest={survey.oldest}
        before={survey.before}
        asOf={survey.asOf}
        floorDays={policy?.floorDays ?? 0}
        eligible={survey.eligible}
        kept={keptTotal(survey.protected)}
      />

      <Disclosure summary="Details: what stays, when the rows date from, where they sit">
        <div className="space-y-6">
          <div>
            <p className="label">Kept in place</p>
            {kept.length > 0 ? (
              <div className="flex flex-wrap gap-1.5 mt-1">
                {kept.map((r) => (
                  <span key={r.key} className="px-3 py-1 text-xs rounded-full bg-surface-sunken text-text-secondary">
                    {r.label} <span className="tabular-nums text-text-primary ml-1">{formatCount(r.count)}</span>
                  </span>
                ))}
              </div>
            ) : (
              <p className="text-xs text-text-secondary">Every row in scope is eligible.</p>
            )}
          </div>

          <Facts>
            <Fact label="Oldest in scope">{survey.oldest ? formatInstant(survey.oldest) : 'Nothing in scope'}</Fact>
            <Fact label="Newest in scope" hint={`The newest ${verb} time the plan reaches. Everything after it stays.`}>
              {survey.newest ? formatInstant(survey.newest) : 'Nothing in scope'}
            </Fact>
            {survey.attributes && (
              <Fact
                label="Attribute rows"
                hint={survey.attributes.exact ? 'Counted exactly.' : `Estimated from ${formatCount(survey.attributes.sampled)} sampled jobs.`}
              >
                {formatCount(survey.attributes.rows)}
                <span className="text-2xs text-text-tertiary ml-1.5">{survey.attributes.perJob.toFixed(1)} per job</span>
              </Fact>
            )}
            <Fact label="Space held" hint="Heap and index bytes the rows occupy. Vacuum reuses it for new rows.">
              {formatBytes(survey.estimatedBytes)}
            </Fact>
            {rehearsal && (
              <Fact label="Measured speed" hint="From one rolled-back batch.">
                {formatCount(Math.round(rehearsal.rowsPerSecond))} rows/s
              </Fact>
            )}
            {isStreamTarget(survey.target) && (
              <Fact label="Dead letters">{survey.includeDeadLettered ? 'Included' : 'Kept'}</Fact>
            )}
          </Facts>

          <RetentionHistogram buckets={survey.histogram} noun={noun} />

          {survey.byEntity && <TopList label="Top entities" rows={survey.byEntity} unnamed="transient" />}
          {survey.byRole && <TopList label="Top roles" rows={survey.byRole} unnamed="no role" />}

          <TableStats tables={survey.tables} />
          {survey.target === SHARED_TABLE_TARGET && (
            <p className="text-2xs text-text-tertiary">
              Every app shares this table, so its size and rows cover all apps. The counts above are this app's.
            </p>
          )}
        </div>
      </Disclosure>
    </section>
  );
}
