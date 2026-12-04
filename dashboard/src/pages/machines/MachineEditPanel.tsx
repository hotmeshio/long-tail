import { useState, type FormEvent } from 'react';
import { Plus, Trash2, X } from 'lucide-react';
import { ApiError } from '../../api/client';
import { removeMachine, saveMachine, type MachineAttributes, type MachineDefinition } from '../../api/machine-index';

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

function messageOf(err: unknown): string {
  if (err instanceof ApiError && err.status === 409) return err.message;
  return (err as Error).message;
}

/**
 * Add a machine to a running fleet, or change one, take it out of service or
 * remove it. The fleet runs again on the new definition on every replica;
 * nothing restarts. A new machine starts from a machine in the same fleet,
 * so its recipes, materials and timings come with it.
 */
export function MachineEditPanel({
  siteId,
  fleetId,
  machine,
  isNew,
  onClose,
  onDone,
}: {
  siteId: string;
  fleetId: string;
  /** The machine to change, or the machine a new one starts from. */
  machine: MachineDefinition;
  isNew: boolean;
  onClose: () => void;
  onDone: (machineId: string | null) => void;
}) {
  const [machineId, setMachineId] = useState(isNew ? '' : machine.machineId);
  const [address, setAddress] = useState(isNew ? '' : String(machine.address ?? ''));
  const [description, setDescription] = useState(isNew ? '' : machine.description);
  const [service, setService] = useState<string>(machine.enabled === false ? SERVICE.OUT : SERVICE.IN);
  const [attributes, setAttributes] = useState<AttributeRow[]>(() => rowsOf(machine.attributes));
  const [busy, setBusy] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [outcome, setOutcome] = useState<{ ok: boolean; message: string } | null>(null);

  const setAttribute = (i: number, patch: Partial<AttributeRow>) => setAttributes((rows) => rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const id = machineId.trim();
    if (!id) {
      setOutcome({ ok: false, message: 'Name the machine.' });
      return;
    }
    const { address: _a, attributes: _attrs, enabled: _e, ...rest } = machine;
    const next: MachineDefinition = {
      ...rest,
      machineId: id,
      description: description.trim() || id,
      ...(address.trim() ? { address: address.trim() } : {}),
      ...(service === SERVICE.OUT ? { enabled: false } : {}),
      ...(attributes.some((r) => r.name.trim()) ? { attributes: attributesFrom(attributes) } : {}),
    };
    setBusy(true);
    try {
      await saveMachine(siteId, fleetId, next);
      setOutcome({ ok: true, message: isNew ? `${id} joined ${fleetId}. Its gateway runs again with it.` : `${id} saved. Its gateway runs again with the change.` });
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
          <p className="text-sm font-mono text-text-primary truncate">{isNew ? `Add a machine to ${fleetId}` : machine.machineId}</p>
          <p className="text-2xs text-text-tertiary mt-0.5">
            {isNew ? `Starts from ${machine.machineId}: process ${machine.process}, its recipes and timings.` : `${siteId} · ${fleetId} · ${machine.process}`}
          </p>
        </div>
        <button onClick={onClose} className="icon-link shrink-0 ml-2" title="Close">
          <X className="w-4 h-4" />
        </button>
      </div>

      <form onSubmit={submit} className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
        {isNew && (
          <div>
            <label htmlFor="machine-id" className="block text-2xs font-medium text-text-secondary uppercase tracking-wide">
              Machine<span className="text-status-error"> *</span>
            </label>
            <input id="machine-id" value={machineId} onChange={(e) => setMachineId(e.target.value)} className="input mt-1 font-mono text-xs w-48" />
            <p className="text-2xs text-text-quaternary mt-1">Name the station: letters, digits, dashes. Escalations and routes use it.</p>
          </div>
        )}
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
          <button type="submit" disabled={busy} className="btn-primary text-xs">{isNew ? 'Add machine' : 'Save'}</button>
          {!isNew && !confirmRemove && (
            <button type="button" disabled={busy} onClick={() => setConfirmRemove(true)} className="text-2xs text-status-error hover:underline">
              Remove this machine
            </button>
          )}
        </div>
        {!isNew && confirmRemove && (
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
