/**
 * A change to one machine's facts: the line it serves, its description, and
 * attributes set or removed by name. Its address, role and service state are
 * not facts; they change with the whole machine (putMachine).
 */

import type { MachineDef } from '../../lib/machines/line';
import { TAG_KEY } from '../../lib/machines/tags';

type AttributeValue = string | number | boolean;

export interface MachineChange {
  /** The production line it serves; null clears it. */
  line?: string | null;
  description?: string;
  attributes?: {
    set?: Record<string, AttributeValue>;
    remove?: string[];
  };
}

/** A change whose shape is wrong: unknown fields, bad names or values. */
export class BadMachineChange extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BadMachineChange';
  }
}

const FIELDS = new Set(['line', 'description', 'attributes']);
const ATTRIBUTE_FIELDS = new Set(['set', 'remove']);
const isScalar = (v: unknown): v is AttributeValue => ['string', 'number', 'boolean'].includes(typeof v);
const isPlainObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/** Refuse a change that is not one: unknown fields, a bad line, attribute names or values. */
export function assertMachineChange(change: unknown): asserts change is MachineChange {
  if (!isPlainObject(change)) throw new BadMachineChange('a change is an object of line, description and attributes');
  const unknown = Object.keys(change).filter((k) => !FIELDS.has(k));
  if (unknown.length) throw new BadMachineChange(`a change cannot set ${unknown.join(', ')}; change the whole machine for that`);
  if (change.line !== undefined && change.line !== null && typeof change.line !== 'string') throw new BadMachineChange('line is text, or null to clear it');
  if (change.description !== undefined && typeof change.description !== 'string') throw new BadMachineChange('description is text');
  if (change.attributes === undefined) return;
  if (!isPlainObject(change.attributes)) throw new BadMachineChange('attributes is { set, remove }');
  const extra = Object.keys(change.attributes).filter((k) => !ATTRIBUTE_FIELDS.has(k));
  if (extra.length) throw new BadMachineChange(`attributes takes set and remove, not ${extra.join(', ')}`);
  const { set = {}, remove = [] } = change.attributes as { set?: unknown; remove?: unknown };
  if (!isPlainObject(set)) throw new BadMachineChange('attributes.set maps names to values');
  if (!Array.isArray(remove)) throw new BadMachineChange('attributes.remove lists names');
  for (const [key, value] of Object.entries(set)) {
    if (!TAG_KEY.test(key)) throw new BadMachineChange(`"${key}" is not an attribute name: letters, digits and underscores`);
    if (!isScalar(value)) throw new BadMachineChange(`${key} must be text, a number or true or false`);
  }
  for (const key of remove) {
    if (typeof key !== 'string' || !TAG_KEY.test(key)) throw new BadMachineChange(`"${String(key)}" is not an attribute name`);
    if (key in set) throw new BadMachineChange(`${key} is both set and removed`);
  }
}

/** The machine with the change applied. A field the change leaves out stays as it is. */
export function applyMachineChange(machine: MachineDef, change: MachineChange): MachineDef {
  const next: MachineDef = { ...machine };
  if (change.line === null || change.line === '') delete next.line;
  else if (change.line !== undefined) next.line = change.line;
  if (change.description !== undefined) next.description = change.description;
  if (change.attributes) {
    const attributes = { ...machine.attributes, ...change.attributes.set };
    for (const key of change.attributes.remove ?? []) delete attributes[key];
    if (Object.keys(attributes).length) next.attributes = attributes;
    else delete next.attributes;
  }
  return next;
}
