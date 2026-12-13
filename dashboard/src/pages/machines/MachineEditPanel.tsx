import { useState, type FormEvent } from 'react';
import { Plus, Trash2, X } from 'lucide-react';
import { ApiError } from '../../api/client';
import { removeMachine, saveMachine, updateMachineFacts, type MachineAttributes, type MachineDefinition, type MachineFactChange } from '../../api/machine-index';

export const MACHINE_EDIT_PANEL_KEY = 'machine-edit';
export const MACHINE_EDIT_PANEL_WIDTH = 460;

const SERVICE = { IN: 'in', OUT: 'out' } as const;

interface AttributeRow {
  name: string;
  value: string;
}

/** Text typed into a value box, read as the scalar it looks like. */
export function attributeValue(text: string): string | number | boolean {
  const t = text.trim();
  if (t === 'true' || t === 'false') return t === 'true';
  return t !== '' && Number.isFinite(Number(t)) ? Number(t) : t;
}

export function attributesFrom(rows: AttributeRow[]): MachineAttributes {
  return Object.fromEntries(rows.filter((r) => r.name.trim()).map((r) => [r.name.trim(), attributeValue(r.value)]));
}

function rowsOf(attributes: MachineAttributes | undefined): AttributeRow[] {
  return Object.entries(attributes ?? {}).map(([name, value]) => ({ name, value: String(value) }));
}

/** What changed in the machine's facts, as a change naming only those fields. */
export function factChange(machine: MachineDefinition, next: { line: string; description: string; attributes: MachineAttributes }): MachineFactChange {
  const change: MachineFactChange = {};
  const line = typeof machine.line === 'string' ? machine.line : '';
  if (next.line !== line) change.line = next.line || null;
  if (next.description !== machine.description) change.description = next.description;
  const before = machine.attributes ?? {};
  const set = Object.fromEntries(Object.entries(next.attributes).filter(([k, v]) => before[k] !== v));
  const remove = Object.keys(before).filter((k) => !(k in next.attributes));
  if (Object.keys(set).length || remove.length) change.attributes = { ...(Object.keys(set).length ? { set } : {}), ...(remove.length ? { remove } : {}) };
  return change;
}

function messageOf(err: unknown): string {
  if (err instanceof ApiError && err.status === 409) return err.message;
  return (err as Error).message;
}

/**
 * Change a machine in a running fleet, take it out of service or remove it.
 * A change to its line, description or attributes is made in place and its
 * gateway keeps running; a new address or service state runs the fleet again.
 * A machine joins through its fleet's provisioning workflow.
 */
export function MachineEditPanel({
  siteId,
  fleetId,
  machine,
  onClose,
  onDone,
}: {
  siteId: string;
  fleetId: string;
  /** The machine to change. */
  machine: MachineDefinition;
  onClose: () => void;
  onDone: (machineId: string | null) => void;
}) {
  const [address, setAddress] = useState(String(machine.address ?? ''));
  const [description, setDescription] = useState(machine.description);
  const [line, setLine] = useState(typeof machine.line === 'string' ? machine.line : '');
  const [service, setService] = useState<string>(machine.enabled === false ? SERVICE.OUT : SERVICE.IN);
  const [attributes, setAttributes] = useState<AttributeRow[]>(() => rowsOf(machine.attributes));
  const [busy, setBusy] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [outcome, setOutcome] = useState<{ ok: boolean; message: string } | null>(null);

  const setAttribute = (i: number, patch: Partial<AttributeRow>) => setAttributes((rows) => rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const id = machine.machineId;
    const facts = { line: line.trim(), description: description.trim() || id, attributes: attributesFrom(attributes) };
    const enabled = service !== SERVICE.OUT;
    const rerun = address.trim() !== String(machine.address ?? '') || enabled !== (machine.enabled !== false);
    setBusy(true);
    try {
      if (rerun) {
        const { address: _a, attributes: _attrs, enabled: _e, line: _l, ...rest } = machine;
        await saveMachine(siteId, fleetId, {
          ...rest,
          description: facts.description,
          ...(facts.line ? { line: facts.line } : {}),
          ...(address.trim() ? { address: address.trim() } : {}),
          ...(enabled ? {} : { enabled: false }),
          ...(Object.keys(facts.attributes).length ? { attributes: facts.attributes } : {}),
        });
        setOutcome({ ok: true, message: `${id} saved. Its gateway runs again with the change.` });
      } else {
        const out = await updateMachineFacts(siteId, fleetId, id, factChange(machine, facts));
        setOutcome({ ok: true, message: out.changed ? `${id} saved. Its gateway keeps running.` : `${id} is unchanged.` });
      }
      onDone(id);
    } catch (err) {
      setOutcome({ ok: false, message: messageOf(err) });
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    setBusy(true);
    try {
      await removeMachine(siteId, fleetId, machine.machineId);
      setOutcome({ ok: true, message: `${machine.machineId} removed from ${fleetId}.` });
      setConfirmRemove(false);
      onDone(null);
    } catch (err) {
      setOutcome({ ok: false, message: messageOf(err) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="h-full flex flex-col">
      <div className="flex items-start justify-between px-5 pt-5 pb-3 border-b border-surface-border/40">
        <div className="min-w-0">
          <p className="text-sm font-mono text-text-primary truncate">{machine.machineId}</p>
          <p className="text-2xs text-text-tertiary mt-0.5">
            {siteId} · {fleetId} · {machine.process}
          </p>
        </div>
        <button onClick={onClose} className="icon-link shrink-0 ml-2" title="Close">
          <X className="w-4 h-4" />
        </button>
      </div>

      <form onSubmit={submit} className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
        <div>
          <label htmlFor="machine-address" className="block text-2xs font-medium text-text-secondary uppercase tracking-wide">Address</label>
          <input id="machine-address" value={address} onChange={(e) => setAddress(e.target.value)} className="input mt-1 font-mono text-xs w-64" />
          <p className="text-2xs text-text-quaternary mt-1">Enter the machine's id on the wire, such as its serial number. Leave it empty to use the station name.</p>
        </div>
        <div>
          <label htmlFor="machine-description" className="block text-2xs font-medium text-text-secondary uppercase tracking-wide">Description</label>
          <input id="machine-description" value={description} onChange={(e) => setDescription(e.target.value)} className="input mt-1 text-xs w-full" />
          <p className="text-2xs text-text-quaternary mt-1">Describe the machine for the people who work beside it.</p>
        </div>
        <div>
          <label htmlFor="machine-line" className="block text-2xs font-medium text-text-secondary uppercase tracking-wide">Line</label>
          <input id="machine-line" value={line} onChange={(e) => setLine(e.target.value)} className="input mt-1 font-mono text-xs w-48" />
          <p className="text-2xs text-text-quaternary mt-1">Enter the production line it serves, such as line-01.</p>
        </div>
        <div>
          <label htmlFor="machine-service" className="block text-2xs font-medium text-text-secondary uppercase tracking-wide">
            Service<span className="text-status-error"> *</span>
          </label>
          <select id="machine-service" value={service} onChange={(e) => setService(e.target.value)} className="select mt-1 text-xs w-48">
            <option value={SERVICE.IN}>In service</option>
            <option value={SERVICE.OUT}>Out of service</option>
          </select>
          <p className="text-2xs text-text-quaternary mt-1">Pick out of service to stop its work; escalations parked for it wait on its role.</p>
        </div>
        <fieldset>
          <legend className="block text-2xs font-medium text-text-secondary uppercase tracking-wide">Attributes</legend>
          <p className="text-2xs text-text-quaternary mt-1 mb-2">Record anything about the machine: model, nozzle, material, bay. Search and filter by them.</p>
          <div className="space-y-1.5">
            {attributes.map((row, i) => (
              <div key={i} className="flex items-center gap-2">
                <input aria-label={`Attribute ${i + 1} name`} value={row.name} onChange={(e) => setAttribute(i, { name: e.target.value })} className="input text-2xs font-mono w-32" />
                <input aria-label={`Attribute ${i + 1} value`} value={row.value} onChange={(e) => setAttribute(i, { value: e.target.value })} className="input text-2xs flex-1" />
                <button type="button" onClick={() => setAttributes((rows) => rows.filter((_, j) => j !== i))} className="icon-link" title="Remove attribute">
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
          <button type="button" onClick={() => setAttributes((rows) => [...rows, { name: '', value: '' }])} className="inline-flex items-center gap-1 text-2xs icon-link mt-2">
            <Plus className="w-3 h-3" />
            Add attribute
          </button>
        </fieldset>
        <div className="flex items-center gap-3">
          <button type="submit" disabled={busy} className="btn-primary text-xs">Save</button>
          {!confirmRemove && (
            <button type="button" disabled={busy} onClick={() => setConfirmRemove(true)} className="text-2xs text-status-error hover:underline">
              Remove this machine
            </button>
          )}
        </div>
        {confirmRemove && (
          <div className="border-l-2 border-status-error pl-3 space-y-2" data-testid="remove-confirm">
            <p className="text-xs text-text-secondary">
              Remove {machine.machineId} from {fleetId}? Its role and bot account stay. A machine holding open escalations stays until they end.
            </p>
            <div className="flex items-center gap-3">
              <button type="button" disabled={busy} onClick={remove} className="text-xs font-medium text-status-error hover:underline">Remove</button>
              <button type="button" disabled={busy} onClick={() => setConfirmRemove(false)} className="text-xs text-text-secondary hover:underline">Keep</button>
            </div>
          </div>
        )}
        {outcome && (
          <p className={`text-xs font-medium ${outcome.ok ? 'text-status-success' : 'text-status-error'}`} data-testid="machine-outcome">{outcome.message}</p>
        )}
      </form>
    </div>
  );
}
