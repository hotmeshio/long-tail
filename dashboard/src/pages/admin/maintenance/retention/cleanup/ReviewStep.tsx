import { useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, Info } from 'lucide-react';
import type {
  RetentionAdviceLevel,
  RetentionPlanResponse,
  RetentionPolicy,
  RetentionTarget,
} from '../../../../../api/retention';
import { formatCount } from '../../../../../lib/format';
import { TARGET_NOUN, formatCountdown, formatEstimate, formatInstant, humanizeInstants } from '../helpers';
import { Band, Disclosure } from '../layout';
import { HealthReport } from '../HealthReport';
import { describePlan } from '../summary';
import { TargetReview } from './TargetReview';

const ADVICE: Record<RetentionAdviceLevel, { label: string; text: string; icon: typeof Info }> = {
  light: { label: 'Light run', text: 'text-status-success', icon: CheckCircle2 },
  moderate: { label: 'Moderate run', text: 'text-text-primary', icon: Info },
  heavy: { label: 'Heavy run', text: 'text-status-warning', icon: AlertTriangle },
};

/** Milliseconds until an instant, refreshed every second while mounted. */
function useRemaining(until: string): number {
  const [remaining, setRemaining] = useState(() => new Date(until).getTime() - Date.now());
  useEffect(() => {
    setRemaining(new Date(until).getTime() - Date.now());
    const timer = setInterval(() => setRemaining(new Date(until).getTime() - Date.now()), 1000);
    return () => clearInterval(timer);
  }, [until]);
  return remaining;
}

/** Why Delete is unavailable, in the order an operator would fix it; null when it is available. */
export function deleteBlocker(opts: { expired: boolean; sessionActive: boolean; stale: boolean; total: number }): string | null {
  if (opts.sessionActive) return 'A session is running. Start this plan once it finishes.';
  if (opts.stale) return 'The scope changed after this plan. Review again to match it.';
  if (opts.expired) return 'This plan expired. Review again for a fresh one.';
  if (opts.total === 0) return 'Every row in scope stays. Widen the age to reach older rows.';
  return null;
}

/** Step 2: what the plan removes and keeps, and the only path to a delete. */
export function ReviewStep({ response, policy, sessionActive, stale, analyzing, onEditScope, onReanalyze, onStep, onDelete }: {
  response: RetentionPlanResponse;
  policy: RetentionPolicy;
  sessionActive: boolean;
  stale: boolean;
  analyzing: boolean;
  onEditScope: () => void;
  onReanalyze: () => void;
  onStep: (target: RetentionTarget, before: string) => void;
  onDelete: () => void;
}) {
  const { plan, survey, rehearsal, advice } = response;
  const remaining = useRemaining(plan.expiresAt);
  const expired = remaining <= 0;
  const lead = describePlan(survey);
  const tone = ADVICE[advice.level];
  const AdviceIcon = tone.icon;
  const blocker = deleteBlocker({ expired, sessionActive, stale, total: plan.totalEligible });

  return (
    <div className="space-y-8 animate-page-enter">
      <Band
        title="Review"
        aside={
          <span className={`text-xs tabular-nums ${expired ? 'text-status-error' : remaining < 120_000 ? 'text-status-warning' : 'text-text-secondary'}`}>
            {expired ? 'Plan expired' : `Plan expires in ${formatCountdown(remaining)}`}
          </span>
        }
      >
        <div className="space-y-5 max-w-form">
          <p className="text-base text-text-primary leading-relaxed">
            {lead.removes} {lead.keeps}
            {lead.newest && <> Nothing after <span className="whitespace-nowrap">{formatInstant(lead.newest)}</span> is touched.</>}
          </p>
          <div className="flex flex-wrap items-end gap-x-10 gap-y-3">
            <div>
              <p className="text-5xl font-light tabular-nums text-text-primary">{formatCount(plan.totalEligible)}</p>
              <p className="text-xs text-text-secondary">rows from <span className="font-mono">{plan.appId}</span></p>
            </div>
            {advice.totalRows > plan.totalEligible && (
              <div>
                <p className="text-2xl font-light tabular-nums text-text-primary">{formatCount(advice.totalRows)}</p>
                <p className="text-xs text-text-secondary">counting attribute rows</p>
              </div>
            )}
            <p className={`flex items-center gap-1.5 text-sm ${tone.text}`}>
              <AdviceIcon className="w-4 h-4" strokeWidth={1.5} aria-hidden />
              {tone.label}
              <span className="text-xs text-text-secondary">
                · {advice.estimatedSeconds == null ? 'time measured once the run starts' : formatEstimate(advice.estimatedSeconds)}
              </span>
            </p>
          </div>

          {advice.suggestedSteps.length > 0 && (
            <div>
              <p className="label">Smaller steps, oldest first</p>
              <p className="hint mt-0 mb-1.5">Pick a step to analyze just that slice.</p>
              <div className="flex flex-wrap gap-1.5">
                {advice.suggestedSteps.map((s) => (
                  <button
                    key={`${s.target}-${s.before}`}
                    type="button"
                    disabled={analyzing}
                    onClick={() => onStep(s.target, s.before)}
                    className="px-3 py-1.5 text-xs rounded-full bg-surface-sunken text-accent hover:bg-accent/10 transition-colors disabled:opacity-40"
                  >
                    {TARGET_NOUN[s.target]} before {formatInstant(s.before)} · {formatCount(s.eligible)}
                  </button>
                ))}
              </div>
            </div>
          )}

          {advice.messages.length > 0 && (
            <Disclosure summary="Notes from the analysis">
              <ul className="text-xs text-text-secondary space-y-1 list-disc list-inside">
                {advice.messages.map((m) => <li key={m}>{humanizeInstants(m)}</li>)}
              </ul>
            </Disclosure>
          )}
          <p className="text-2xs text-text-tertiary">
            Plan {plan.id} · frozen at {formatInstant(plan.asOf)} · a run stops at these counts
          </p>
        </div>
      </Band>

      <div>
        {survey.targets.map((t) => (
          <TargetReview
            key={t.target}
            survey={t}
            policy={policy.targets.find((p) => p.target === t.target)}
            rehearsal={rehearsal?.find((r) => r.target === t.target)}
          />
        ))}
      </div>

      <Disclosure summary="Database health at analysis time">
        <HealthReport health={survey.health} policy={policy} />
      </Disclosure>

      <div className="flex flex-wrap items-center gap-3 pt-4 border-t border-surface-border">
        <button type="button" onClick={onEditScope} className="btn-secondary">Edit scope</button>
        <button type="button" onClick={onReanalyze} disabled={analyzing} className="btn-ghost">
          {analyzing ? 'Reviewing…' : 'Review again'}
        </button>
        <span className="flex-1" />
        <p className="text-2xs text-text-tertiary">{blocker ?? 'Delete opens a confirmation with the impact and pacing.'}</p>
        <button
          type="button"
          onClick={onDelete}
          disabled={!!blocker}
          className="px-5 py-2.5 bg-status-error text-text-inverse text-sm font-medium hover:opacity-90 transition-opacity disabled:opacity-40 disabled:cursor-not-allowed"
          style={{ borderRadius: 'var(--lt-radius-field)' }}
        >
          Delete…
        </button>
      </div>
    </div>
  );
}
