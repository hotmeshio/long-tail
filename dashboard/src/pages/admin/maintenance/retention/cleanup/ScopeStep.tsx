import type { RetentionPolicy, RetentionTarget } from '../../../../../api/retention';
import { TARGET_ORDER, floorMessage, scopeBefore, type TargetScope } from '../helpers';
import { Band, Choice } from '../layout';
import { TargetTabs } from './TargetTabs';

const REHEARSE_OPTIONS: Array<{ key: 'rehearse' | 'skip'; label: string }> = [
  { key: 'rehearse', label: 'Measure speed' },
  { key: 'skip', label: 'Skip measuring' },
];

export interface ScopeState {
  scopes: TargetScope[];
  rehearse: boolean;
}

/** True when every included target has a valid cutoff past its floor. */
export function isScopeReady(state: ScopeState, policy: RetentionPolicy, now: Date): boolean {
  const included = state.scopes.filter((s) => s.included);
  if (included.length === 0) return false;
  return included.every((s) => {
    const targetPolicy = policy.targets.find((t) => t.target === s.target);
    const before = scopeBefore(s, now);
    return !!targetPolicy && !!before && !floorMessage(before, targetPolicy, now);
  });
}

/** Step 1: the tables and how old a row must be. Review only reads. */
export function ScopeStep({ policy, appId, state, onChange, onAnalyze, analyzing, error }: {
  policy: RetentionPolicy;
  appId: string;
  state: ScopeState;
  onChange: (next: ScopeState) => void;
  onAnalyze: () => void;
  analyzing: boolean;
  error: string | null;
}) {
  const now = new Date();
  const app = policy.apps.find((a) => a.schema === appId);
  const available = TARGET_ORDER.filter((t) => !app || app.tables.includes(t));
  const ready = isScopeReady(state, policy, now) && policy.signingReady;

  const updateScope = (target: RetentionTarget, next: TargetScope) =>
    onChange({ ...state, scopes: state.scopes.map((s) => (s.target === target ? next : s)) });

  return (
    <form
      className="space-y-8 animate-page-enter"
      onSubmit={(e) => {
        e.preventDefault();
        if (ready && !analyzing) onAnalyze();
      }}
    >
      <Band title="Scope">
        <div className="space-y-6 max-w-5xl">
          <div>
            <p className="label">Tables in <span className="font-mono">{appId}</span></p>
            <p className="hint mt-0 mb-1">Check the tables this cleanup includes. Each one keeps its own age.</p>
          </div>
          <TargetTabs policy={policy} targets={available} scopes={state.scopes} now={now} onUpdate={updateScope} />
        </div>
      </Band>

      <div className="space-y-4 max-w-form">
        {/* Hidden for now: plans are made without the rolled-back speed batch. */}
        <div className="hidden">
          <p className="label">Speed check</p>
          <p className="hint mt-0 mb-1.5">
            Run one small batch per table inside a transaction, then roll it back. The timing sharpens the estimate.
          </p>
          <Choice
            id="retention-rehearse"
            label="Speed check"
            options={REHEARSE_OPTIONS}
            value={state.rehearse ? 'rehearse' : 'skip'}
            onChange={(k) => onChange({ ...state, rehearse: k === 'rehearse' })}
          />
        </div>

        {!policy.signingReady && (
          <p role="alert" className="text-xs text-status-error">
            Set JWT_SECRET on the server to sign plans, then reload this page.
          </p>
        )}
        {error && <p role="alert" className="text-xs text-status-error">{error}</p>}

        <div className="flex flex-wrap items-center gap-3">
          <button type="submit" className="btn-primary" disabled={!ready || analyzing}>
            {analyzing ? 'Reviewing…' : 'Review'}
          </button>
          <p className="text-2xs text-text-tertiary">Returns the execution plan. Deleting waits for your confirmation.</p>
        </div>
      </div>
    </form>
  );
}
