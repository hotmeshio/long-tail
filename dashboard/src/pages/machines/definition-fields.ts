/** Each machine-definition field with what it does, grouped by what it governs. */

export interface FieldValue {
  /** What the definition sets, or null when the field is unset. */
  value: string | null;
  /** What applies when the field is unset. */
  fallback?: string;
}

export interface DefinitionField {
  key: string;
  purpose: string;
  read: (def: Record<string, unknown>) => FieldValue;
}

export interface FieldGroup {
  title: string;
  fields: DefinitionField[];
}

const set = (v: unknown): string | null => {
  if (v === undefined || v === null || v === '') return null;
  if (Array.isArray(v)) return v.length ? v.map(String).join(', ') : null;
  if (typeof v === 'boolean') return v ? 'yes' : 'no';
  if (typeof v === 'object') {
    const keys = Object.keys(v as object);
    return keys.length ? keys.join(', ') : null;
  }
  return String(v);
};

const seconds = (v: unknown): string | null => (typeof v === 'number' ? `${v} s` : null);

const listed = (v: unknown, label: (m: Record<string, unknown>) => string): string | null => (Array.isArray(v) && v.length
  ? v.map((m) => (m && typeof m === 'object' ? label(m as Record<string, unknown>) : String(m))).join(', ')
  : null);

const material = (m: Record<string, unknown>) => (m.lot ? `${String(m.material)} (lot ${String(m.lot)})` : String(m.material));
const measurement = (m: Record<string, unknown>) => (m.unit ? `${String(m.name)} (${String(m.unit)})` : String(m.name));

export const DEFINITION_GROUPS: FieldGroup[] = [
  {
    title: 'Where it is heard',
    fields: [
      { key: 'machineId', purpose: 'The station: the id escalations, roles and routes name.', read: (d) => ({ value: set(d.machineId) }) },
      { key: 'address', purpose: 'Its identity on the wire: topic level, client id, certificate.', read: (d) => ({ value: set(d.address), fallback: 'the station id' }) },
      { key: 'role', purpose: 'Handoffs for it park on this role until it takes them.', read: (d) => ({ value: set(d.role), fallback: `line-${String(d.process ?? '')}` }) },
      { key: 'process', purpose: 'The step it performs in the fleet.', read: (d) => ({ value: set(d.process) }) },
      { key: 'enabled', purpose: 'Off: the gateway neither hears it nor sends it work, and its escalations wait on its role.', read: (d) => ({ value: set(d.enabled), fallback: 'yes' }) },
    ],
  },
  {
    title: 'How work reaches it',
    fields: [
      { key: 'queueDepth', purpose: 'Most jobs it is sent or holds at once. Further handoffs wait on its role.', read: (d) => ({ value: set(d.queueDepth), fallback: 'no limit' }) },
      { key: 'paceBy', purpose: 'ready: it takes a job only after it says it is ready for one.', read: (d) => ({ value: set(d.paceBy), fallback: 'queue depth alone' }) },
      { key: 'requireArtifact', purpose: 'Refuses a handoff with no artifact (url and sha256) before anything is sent.', read: (d) => ({ value: set(d.requireArtifact), fallback: 'no' }) },
      { key: 'allowedSoftware', purpose: 'The software versions the fleet dispatches to.', read: (d) => ({ value: set(d.allowedSoftware), fallback: 'any' }) },
      { key: 'software', purpose: 'The software version the machine reports.', read: (d) => ({ value: set(d.software) }) },
    ],
  },
  {
    title: 'What it runs',
    fields: [
      { key: 'carrier', purpose: 'Whether it binds units to a carrier, releases them from one, or neither.', read: (d) => ({ value: set(d.carrier) }) },
      { key: 'cycleSec', purpose: 'Seconds one job takes.', read: (d) => ({ value: seconds(d.cycleSec) }) },
      { key: 'changeoverSec', purpose: 'Seconds a recipe change takes.', read: (d) => ({ value: seconds(d.changeoverSec) }) },
      { key: 'progressEverySec', purpose: 'Seconds between progress reports while a job runs.', read: (d) => ({ value: seconds(d.progressEverySec) }) },
      { key: 'materials', purpose: 'Materials it consumes.', read: (d) => ({ value: listed(d.materials, material) }) },
      { key: 'measurements', purpose: 'Readings it reports.', read: (d) => ({ value: listed(d.measurements, measurement) }) },
      { key: 'rejectReason', purpose: 'The reason a rejected unit reports when none is given.', read: (d) => ({ value: set(d.rejectReason) }) },
    ],
  },
];

/** The fields a group shows: every set field, and unset ones that carry a fallback. */
export function shownFields(group: FieldGroup, def: Record<string, unknown>): Array<DefinitionField & FieldValue> {
  return group.fields
    .map((f) => ({ ...f, ...f.read(def) }))
    .filter((f) => f.value !== null || f.fallback !== undefined);
}
