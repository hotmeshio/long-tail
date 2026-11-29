import { useRef, useState, type KeyboardEvent } from 'react';
import { Check } from 'lucide-react';
import type { RetentionPolicy, RetentionTarget, RetentionTargetPolicy } from '../../../../../api/retention';
import { AgeControl } from '../AgeControl';
import { floorMessage, isStreamTarget, scopeBefore, summarizeTargetScope, type TargetScope } from '../helpers';
import { Choice } from '../layout';
import { TARGET_SHORT } from '../summary';

const DEAD_LETTER_OPTIONS: Array<{ key: 'keep' | 'delete'; label: string }> = [
  { key: 'keep', label: 'Keep dead letters' },
  { key: 'delete', label: 'Delete dead letters too' },
];

const tabId = (target: RetentionTarget) => `retention-tab-${target}`;
const panelId = (target: RetentionTarget) => `retention-panel-${target}`;

function IncludeBox({ target, label, checked, onToggle }: {
  target: RetentionTarget;
  label: string;
  checked: boolean;
  onToggle: () => void;
}) {
  return (
    <label className="relative flex items-center cursor-pointer" htmlFor={`retention-include-${target}`}>
      <input
        id={`retention-include-${target}`}
        type="checkbox"
        className="peer sr-only"
        checked={checked}
        onChange={onToggle}
        aria-label={`Include ${label}`}
      />
      <span
        aria-hidden
        className={`flex items-center justify-center w-4 h-4 rounded-sm border transition-colors peer-focus-visible:ring-1 peer-focus-visible:ring-accent ${
          checked ? 'bg-accent border-accent text-text-inverse' : 'border-text-tertiary/60 text-transparent'
        }`}
      >
        <Check className="w-3 h-3" strokeWidth={2.5} />
      </span>
    </label>
  );
}

/** One tab per table: the box turns it on or off, the tab opens its settings. */
export function TargetTabs({ policy, targets, scopes, now, onUpdate }: {
  policy: RetentionPolicy;
  targets: RetentionTarget[];
  scopes: TargetScope[];
  now: Date;
  onUpdate: (target: RetentionTarget, next: TargetScope) => void;
}) {
  const [selected, setSelected] = useState<RetentionTarget>(targets[0]);
  const tabRefs = useRef(new Map<RetentionTarget, HTMLButtonElement>());
  const current = targets.includes(selected) ? selected : targets[0];

  const policyOf = (t: RetentionTarget) => policy.targets.find((p) => p.target === t);
  const scopeOf = (t: RetentionTarget) => scopes.find((s) => s.target === t);
  const toggle = (t: RetentionTarget) => {
    const scope = scopeOf(t);
    if (scope) onUpdate(t, { ...scope, included: !scope.included });
  };

  const moveFocus = (e: KeyboardEvent, index: number) => {
    const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const next = targets[(index + step + targets.length) % targets.length];
    setSelected(next);
    tabRefs.current.get(next)?.focus();
  };

  return (
    <div className="@container">
      {/* One row that never wraps: short labels below the split width, labels alone when tighter still. */}
      <div role="tablist" aria-label="Tables" className="flex flex-nowrap overflow-x-auto border-b border-surface-border">
        {targets.map((t, i) => {
          const s = scopeOf(t);
          const p = policyOf(t);
          if (!s || !p) return null;
          const active = t === current;
          const invalid = s.included && !!floorMessage(scopeBefore(s, now), p, now);
          const tabSummary = !s.included ? 'Kept as is' : invalid ? `Inside the ${p.floorDays}-day minimum` : summarizeTargetScope(s, now);
          return (
            <div
              key={t}
              role="presentation"
              className={`flex shrink-0 items-center gap-2 @split:gap-2.5 pl-2 pr-3 @split:pl-3 @split:pr-4 py-2.5 -mb-px border-b-2 transition-colors ${
                active ? 'border-accent' : 'border-transparent hover:border-surface-border'
              }`}
            >
              <IncludeBox target={t} label={p.label} checked={s.included} onToggle={() => toggle(t)} />
              <button
                ref={(el) => { if (el) tabRefs.current.set(t, el); }}
                id={tabId(t)}
                type="button"
                role="tab"
                aria-selected={active}
                aria-controls={panelId(t)}
                tabIndex={active ? 0 : -1}
                onClick={() => setSelected(t)}
                onKeyDown={(e) => moveFocus(e, i)}
                title={tabSummary}
                aria-label={`${p.label}: ${tabSummary}`}
                className="w-auto @dict-pairs:w-24 @split:w-40 text-left whitespace-nowrap focus:outline-none focus-visible:underline"
              >
                <span className={`block truncate text-sm ${s.included ? 'text-text-primary' : 'text-text-tertiary'} ${active ? 'font-medium' : ''}`}>
                  <span className="hidden @split:inline">{p.label}</span>
                  <span className="@split:hidden">{TARGET_SHORT[t]}</span>
                </span>
                <span className={`hidden @dict-pairs:block truncate text-2xs ${invalid ? 'text-status-error' : 'text-text-tertiary'}`}>
                  {tabSummary}
                </span>
              </button>
            </div>
          );
        })}
      </div>

      {/* Every pane shares one grid cell, so the area keeps the tallest pane's height and nothing moves. */}
      <div className="grid">
        {targets.map((t) => {
          const s = scopeOf(t);
          const p = policyOf(t);
          if (!s || !p) return null;
          return (
            <TargetPanel
              key={t}
              policy={p}
              scope={s}
              now={now}
              visible={t === current}
              onUpdate={(next) => onUpdate(t, next)}
            />
          );
        })}
      </div>
    </div>
  );
}

function TargetPanel({ policy, scope, now, visible, onUpdate }: {
  policy: RetentionTargetPolicy;
  scope: TargetScope;
  now: Date;
  visible: boolean;
  onUpdate: (next: TargetScope) => void;
}) {
  const target = scope.target;
  return (
    <div
      id={panelId(target)}
      role="tabpanel"
      aria-labelledby={tabId(target)}
      aria-hidden={!visible}
      className={`[grid-area:1/1] pt-5 space-y-4 ${visible ? '' : 'invisible'}`}
    >
      <p className="text-xs text-text-secondary max-w-prose">{policy.description}</p>
      <fieldset
        disabled={!scope.included}
        aria-label={`${policy.label} settings`}
        className={`grid grid-cols-1 lg:grid-cols-2 gap-x-12 gap-y-5 items-start transition-opacity ${scope.included ? '' : 'opacity-40 select-none'}`}
      >
        <AgeControl scope={scope} policy={policy} now={now} onChange={onUpdate} />
        {isStreamTarget(target) && (
          <div>
            <p className="label">Dead letters</p>
            <p className="hint mt-0 mb-1.5">Keep messages that exhausted their retries for inspection, or include them.</p>
            <Choice
              id={`retention-dead-${target}`}
              label="Dead letters"
              options={DEAD_LETTER_OPTIONS}
              value={scope.includeDeadLettered ? 'delete' : 'keep'}
              onChange={(k) => onUpdate({ ...scope, includeDeadLettered: k === 'delete' })}
            />
          </div>
        )}
      </fieldset>
    </div>
  );
}
