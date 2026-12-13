import { useState } from 'react';
import { Plus, X } from 'lucide-react';

/** Add one tag to the filter: a key (site, fleet, line, process or any attribute), then a value, both suggested. */
export function TagPicker({ known, onAdd }: { known: Record<string, string[]>; onAdd: (key: string, value: string) => void }) {
  const [key, setKey] = useState('');
  const [value, setValue] = useState('');
  const add = () => {
    if (!key.trim() || !value.trim()) return;
    onAdd(key.trim(), value.trim());
    setKey('');
    setValue('');
  };
  return (
    <form
      className="flex items-center gap-2"
      aria-label="Add a tag filter"
      onSubmit={(e) => {
        e.preventDefault();
        add();
      }}
    >
      <label className="text-2xs font-medium text-text-tertiary whitespace-nowrap" htmlFor="machine-tag-key">Tag</label>
      <input id="machine-tag-key" list="machine-tag-keys" value={key} onChange={(e) => setKey(e.target.value)} placeholder="site, line, model…" className="input text-2xs py-1 w-32" />
      <datalist id="machine-tag-keys">{Object.keys(known).map((k) => <option key={k} value={k} />)}</datalist>
      <input aria-label="Tag value" list="machine-tag-values" value={value} onChange={(e) => setValue(e.target.value)} placeholder="value" className="input text-2xs py-1 w-32" />
      <datalist id="machine-tag-values">{(known[key] ?? []).map((v) => <option key={v} value={v} />)}</datalist>
      <button type="submit" className="inline-flex items-center gap-1 text-2xs icon-link whitespace-nowrap" disabled={!key.trim() || !value.trim()}>
        <Plus className="w-3 h-3" />
        Filter
      </button>
    </form>
  );
}

/** The tags the page is filtered on, each removable, and a way to clear them all. */
export function TagChips({ tags, onRemove, onClear }: { tags: Record<string, string>; onRemove: (key: string) => void; onClear: () => void }) {
  const entries = Object.entries(tags);
  if (!entries.length) return null;
  return (
    <div className="flex flex-wrap items-center gap-2 mb-3" role="group" aria-label="Tag filters">
      {entries.map(([key, value]) => (
        <span key={key} className="inline-flex items-center gap-1.5 px-2 py-0.5 text-2xs rounded-full border border-accent/40 text-text-primary">
          <span className="font-mono"><span className="text-text-tertiary">{key}</span> = {value}</span>
          <button type="button" onClick={() => onRemove(key)} className="icon-link" aria-label={`Remove ${key} = ${value}`}>
            <X className="w-3 h-3" />
          </button>
        </span>
      ))}
      {entries.length > 1 && (
        <button type="button" onClick={onClear} className="text-2xs icon-link">clear all</button>
      )}
    </div>
  );
}
