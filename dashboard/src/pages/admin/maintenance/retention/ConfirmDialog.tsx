import { useEffect, useRef, useState } from 'react';
import { ShieldOff } from 'lucide-react';
import { Modal } from '../../../../components/common/modal/Modal';
import type { RetentionPacing, RetentionPlanResponse, RetentionPolicy } from '../../../../api/retention';
import { formatCount } from '../../../../lib/format';
import { confirmMatches, formatEstimate } from './helpers';
import { Disclosure, Fact, Facts } from './layout';
import { PacingControls, defaultPacingDraft, resolvePacing, type PacingDraft } from './PacingControls';

/** Step 3: impact, pacing, and the typed phrase that starts the session. */
export function ConfirmDialog({ open, response, policy, onClose, onConfirm, starting, error }: {
  open: boolean;
  response: RetentionPlanResponse;
  policy: RetentionPolicy;
  onClose: () => void;
  onConfirm: (confirm: string, pacing: RetentionPacing) => void;
  starting: boolean;
  error: string | null;
}) {
  const { plan, advice, survey } = response;
  const [phrase, setPhrase] = useState('');
  const [draft, setDraft] = useState<PacingDraft>(() => defaultPacingDraft(policy));
  const phraseRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    setPhrase('');
    setDraft(defaultPacingDraft(policy));
    // Wait for the portal to mount before moving focus.
    const t = setTimeout(() => phraseRef.current?.focus(), 0);
    return () => clearTimeout(t);
  }, [open, policy]);

  const pacing = resolvePacing(draft, policy);
  const matches = confirmMatches(phrase, plan.confirmPhrase);
  const attributeRows = survey.targets.reduce((sum, t) => sum + (t.attributes?.rows ?? 0), 0);
  const guard = policy.guardrails;

  return (
    <Modal open={open} onClose={onClose} title="Delete permanently" maxWidth="max-w-2xl" closeOnBackdrop={false}>
      <form
        className="space-y-6"
        onSubmit={(e) => {
          e.preventDefault();
          if (matches && pacing && !starting) onConfirm(phrase, pacing);
        }}
      >
        <div className="flex items-start gap-2 border-l-2 border-status-error/70 pl-3 py-1">
          <ShieldOff className="w-4 h-4 text-status-error shrink-0 mt-0.5" strokeWidth={1.5} aria-hidden />
          <p className="text-xs text-text-secondary leading-relaxed">
            Deleted rows are gone for good. Take a database snapshot first when running against production.
          </p>
        </div>

        <Facts>
          <Fact label="Rows">{formatCount(plan.totalEligible)}</Fact>
          <Fact label="Attribute rows">{formatCount(attributeRows)}</Fact>
          <Fact label="Estimated time">{formatEstimate(advice.estimatedSeconds)}</Fact>
          <Fact label="App">{plan.appId}</Fact>
        </Facts>

        <div>
          <p className="label">Guardrails</p>
          <p className="hint mt-0 mb-1.5">The session pauses itself when any of these trip, and resumes once they clear.</p>
          <ul className="text-xs text-text-secondary space-y-0.5 list-disc list-inside">
            <li>Replication lag above {formatCount(guard.maxReplicationLagMb)} MB</li>
            <li>Engine backlog above {guard.maxBacklogGrowth}× its starting level</li>
            <li>Dead rows above {formatCount(guard.maxDeadRows)} on a table, until vacuum catches up</li>
            <li>Any database session waiting on its locks</li>
          </ul>
        </div>

        <Disclosure summary={pacing ? 'Pacing: gentle defaults, adjustable' : 'Pacing: a value is out of range'} defaultOpen={!pacing}>
          <PacingControls policy={policy} draft={draft} onChange={setDraft} />
        </Disclosure>

        <div>
          <label htmlFor="retention-confirm" className="label">
            Confirmation <span className="text-status-error" aria-hidden>*</span>
          </label>
          <p id="retention-confirm-hint" className="hint mt-0 mb-1.5">
            Type <span className="font-mono text-text-primary select-all">{plan.confirmPhrase}</span> to start the session. One session runs at a time; you can pause or cancel it safely.
          </p>
          <input
            ref={phraseRef}
            id="retention-confirm"
            type="text"
            autoComplete="off"
            spellCheck={false}
            required
            aria-describedby="retention-confirm-hint"
            value={phrase}
            onChange={(e) => setPhrase(e.target.value)}
            className="input font-mono"
          />
        </div>

        {error && <p role="alert" className="text-xs text-status-error">{error}</p>}

        <div className="flex justify-end gap-3">
          <button type="button" onClick={onClose} className="btn-secondary">Keep the data</button>
          <button
            type="submit"
            disabled={!matches || !pacing || starting}
            className="px-5 py-2.5 bg-status-error text-text-inverse text-sm font-medium hover:opacity-90 transition-opacity disabled:opacity-40 disabled:cursor-not-allowed"
            style={{ borderRadius: 'var(--lt-radius-field)' }}
          >
            {starting ? 'Starting…' : 'Delete permanently'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
