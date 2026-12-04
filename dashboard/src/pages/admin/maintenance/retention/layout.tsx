import { useId, useState, type ReactNode } from 'react';
import { ChevronRight } from 'lucide-react';
import { Collapsible } from '../../../../components/common/layout/Collapsible';
export { Band, Fact, Facts } from '../../../../components/common/layout/Band';

/** A labeled input in the fixed anatomy: label, instruction, control. */
export function Labeled({ id, label, instruction, children, error }: {
  id: string;
  label: string;
  instruction: string;
  children: ReactNode;
  error?: string | null;
}) {
  return (
    <div>
      <label htmlFor={id} className="label">{label}</label>
      <p id={`${id}-hint`} className="hint mt-0 mb-1.5">{instruction}</p>
      {children}
      {error && (
        <p id={`${id}-error`} role="alert" className="text-2xs text-status-error mt-1.5">{error}</p>
      )}
    </div>
  );
}

/** A two-or-more option switch whose current choice is always visible. */
export function Choice<K extends string>({ id, options, value, onChange, label }: {
  id: string;
  options: Array<{ key: K; label: string }>;
  value: K;
  onChange: (key: K) => void;
  label: string;
}) {
  return (
    <div id={id} role="radiogroup" aria-label={label} className="inline-flex flex-wrap gap-1 p-0.5 bg-surface-sunken rounded-lg">
      {options.map((o) => {
        const active = o.key === value;
        return (
          <button
            key={o.key}
            type="button"
            role="radio"
            aria-checked={active}
            onClick={() => onChange(o.key)}
            className={`px-3 py-1.5 text-xs rounded-md transition-colors ${
              active ? 'bg-accent/10 text-accent font-medium' : 'text-text-tertiary hover:text-text-secondary hover:bg-surface-hover'
            }`}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

/** A selectable chip for pick-any tags and presets. */
export function Chip({ selected, onClick, children, title, disabled = false }: {
  selected: boolean;
  onClick: () => void;
  children: ReactNode;
  title?: string;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      title={title}
      onClick={onClick}
      disabled={disabled}
      className={`px-3 py-1.5 text-xs rounded-full transition-colors disabled:opacity-40 disabled:cursor-not-allowed ${
        selected ? 'bg-accent text-text-inverse font-medium' : 'bg-surface-sunken text-text-secondary enabled:hover:text-text-primary'
      }`}
    >
      {children}
    </button>
  );
}

/** A titled region that opens on demand; the title states what is inside. */
export function Disclosure({ summary, children, defaultOpen = false }: {
  summary: string;
  children: ReactNode;
  defaultOpen?: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const id = useId();
  return (
    <div>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen((v) => !v)}
        className="flex items-center gap-2 w-full text-left text-xs text-text-secondary hover:text-text-primary py-1"
      >
        <ChevronRight className={`w-3.5 h-3.5 shrink-0 transition-transform ${open ? 'rotate-90' : ''}`} strokeWidth={1.5} aria-hidden />
        <span className="font-medium">{summary}</span>
        <span className="flex-1 border-b border-surface-border/60" aria-hidden />
      </button>
      <div id={id}>
        <Collapsible open={open}>
          <div className="pt-3 pl-5">{children}</div>
        </Collapsible>
      </div>
    </div>
  );
}
