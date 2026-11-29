import { useEffect, useRef, useState } from 'react';
import {
  useCreateRetentionPlan,
  useRetentionSession,
  useRetentionSessionCommand,
  useStartRetentionSession,
  type RetentionPacing,
  type RetentionPlanRequest,
  type RetentionPlanResponse,
  type RetentionPolicy,
  type RetentionSession,
  type RetentionTarget,
} from '../../../../../api/retention';
import { ConfirmDialog } from '../ConfirmDialog';
import { TARGET_ORDER, buildPlanRequest, buildStepRequest, defaultScope } from '../helpers';
import { SessionMonitor } from '../SessionMonitor';
import { ReviewStep } from './ReviewStep';
import { ScopeStep, type ScopeState } from './ScopeStep';



type Step = 'scope' | 'review';

function initialScope(policy: RetentionPolicy): ScopeState {
  const scopes = TARGET_ORDER
    .map((t) => policy.targets.find((p) => p.target === t))
    .filter((p): p is NonNullable<typeof p> => !!p)
    .map(defaultScope);
  return { scopes, rehearse: false };
}

const messageOf = (error: unknown): string | null =>
  !error ? null : error instanceof Error ? error.message : String(error);

/** New cleanup: one screen per step, from scope to a watched session. */
export function CleanupWizard({ policy, appId, active, onSchedule }: {
  policy: RetentionPolicy;
  appId: string;
  /** The session holding the one-at-a-time slot, if any. */
  active: RetentionSession | null;
  onSchedule: (session: RetentionSession) => void;
}) {
  const createPlan = useCreateRetentionPlan();
  const startSession = useStartRetentionSession();
  const command = useRetentionSessionCommand();

  const [scope, setScope] = useState<ScopeState>(() => initialScope(policy));
  const [step, setStep] = useState<Step>('scope');
  const [plan, setPlan] = useState<RetentionPlanResponse | null>(null);
  const [planKey, setPlanKey] = useState<string | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [watchedId, setWatchedId] = useState<string | null>(null);

  // A session started anywhere takes the view and stays there, result included, until dismissed.
  useEffect(() => {
    if (active?.id) setWatchedId(active.id);
  }, [active?.id]);
  const sessionId = watchedId ?? active?.id ?? null;
  const sessionQuery = useRetentionSession(sessionId);
  const session = sessionQuery.data?.session ?? (active?.id === sessionId ? active : null);

  // Each step is its own screen: bring its top into view when the step changes, not on first paint.
  const rootRef = useRef<HTMLDivElement>(null);
  const firstPaint = useRef(true);
  useEffect(() => {
    if (firstPaint.current) {
      firstPaint.current = false;
      return;
    }
    rootRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
  }, [step, sessionId]);

  const scopeKey = JSON.stringify({ appId, scope });
  const stale = !!plan && planKey !== null && planKey !== scopeKey;

  const analyze = (request: RetentionPlanRequest, key: string | null) => {
    createPlan.mutate(request, {
      onSuccess: (response) => {
        setPlan(response);
        setPlanKey(key);
        setStep('review');
      },
    });
  };
  const analyzeScope = () => analyze(buildPlanRequest(appId, scope.scopes, scope.rehearse), scopeKey);
  const analyzeStep = (target: RetentionTarget, before: string) => analyze(buildStepRequest(appId, target, before), null);

  const start = (confirm: string, pacing: RetentionPacing) => {
    if (!plan) return;
    startSession.mutate(
      { token: plan.plan.token, confirm, pacing },
      {
        onSuccess: ({ session: started }) => {
          setWatchedId(started.id);
          setConfirmOpen(false);
          setPlan(null);
          setStep('scope');
        },
      },
    );
  };

  const startOver = () => {
    setWatchedId(null);
    setStep('scope');
  };

  const current = session ? 'run' : confirmOpen ? 'confirm' : step === 'review' && plan ? 'review' : 'scope';
  return (
    <div ref={rootRef} className="space-y-6 scroll-mt-4">
      {session ? (
        <SessionMonitor
          session={session}
          onCommand={(c) => command.mutate({ id: session.id, command: c })}
          commanding={command.isPending}
          commandError={messageOf(command.error)}
          onSchedule={() => onSchedule(session)}
          onNewCleanup={startOver}
        />
      ) : current === 'review' && plan ? (
        <ReviewStep
          response={plan}
          policy={policy}
          sessionActive={!!active}
          stale={stale}
          analyzing={createPlan.isPending}
          onEditScope={() => setStep('scope')}
          onReanalyze={analyzeScope}
          onStep={analyzeStep}
          onDelete={() => { startSession.reset(); setConfirmOpen(true); }}
        />
      ) : (
        <ScopeStep
          policy={policy}
          appId={appId}
          state={scope}
          onChange={setScope}
          onAnalyze={analyzeScope}
          analyzing={createPlan.isPending}
          error={messageOf(createPlan.error)}
        />
      )}

      {plan && (
        <ConfirmDialog
          open={confirmOpen}
          response={plan}
          policy={policy}
          onClose={() => setConfirmOpen(false)}
          onConfirm={start}
          starting={startSession.isPending}
          error={messageOf(startSession.error)}
        />
      )}
    </div>
  );
}
