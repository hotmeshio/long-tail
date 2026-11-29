import { describe, it, expect } from 'vitest';
import {
  declaredKind,
  partitionCells,
  isDictionaryField,
  sectionOptionsFor,
  type FormEntry,
} from '../resolver-form/form-cells';

const entries = (obj: Record<string, unknown>): FormEntry[] =>
  Object.entries(obj) as FormEntry[];

describe('isDictionaryField', () => {
  it('requires readOnly', () => {
    const schema = { 'x-lt-display': 'dictionary', properties: { a: { type: 'string' } } };
    expect(isDictionaryField(schema, null, 'a')).toBe(false);
  });

  it('honors schema-root display for readOnly fields', () => {
    const schema = { 'x-lt-display': 'dictionary', properties: { a: { readOnly: true } } };
    expect(isDictionaryField(schema, null, 'a')).toBe(true);
  });

  it('honors section-level options', () => {
    const schema = {
      'x-lt-section-options': { Facts: { display: 'dictionary' } },
      properties: { a: { readOnly: true, 'x-lt-section': 'Facts' } },
    };
    expect(isDictionaryField(schema, 'Facts', 'a')).toBe(true);
    expect(isDictionaryField(schema, 'Other', 'a')).toBe(false);
  });

  it('field-level display overrides section and root', () => {
    const schema = {
      'x-lt-display': 'dictionary',
      properties: {
        a: { readOnly: true, 'x-lt-display': 'default' },
        b: { readOnly: true },
      },
    };
    expect(isDictionaryField(schema, null, 'a')).toBe(false);
    expect(isDictionaryField(schema, null, 'b')).toBe(true);
  });

  it('content widgets never render as dictionary rows', () => {
    const schema = {
      'x-lt-display': 'dictionary',
      properties: { a: { readOnly: true, 'x-lt-widget': 'markdown' } },
    };
    expect(isDictionaryField(schema, null, 'a')).toBe(false);
  });

  it('embed widgets keep their block rendering on a dictionary form', () => {
    const schema = {
      'x-lt-display': 'dictionary',
      properties: {
        orders: { readOnly: true, 'x-lt-widget': 'roster' },
        related: { readOnly: true, 'x-lt-widget': 'escalation-list' },
        po: { type: 'string', readOnly: true },
      },
    };
    expect(isDictionaryField(schema, null, 'orders')).toBe(false);
    expect(isDictionaryField(schema, null, 'related')).toBe(false);
    expect(isDictionaryField(schema, null, 'po')).toBe(true);
  });
});

describe('partitionCells', () => {
  it('merges consecutive dictionary fields into one cell', () => {
    const schema = {
      'x-lt-display': 'dictionary',
      properties: {
        po: { readOnly: true },
        order_id: { readOnly: true },
        approved: { type: 'boolean' },
      },
    };
    const cells = partitionCells(entries({ po: 'x', order_id: 'y', approved: false }), schema, null, undefined);
    expect(cells.map((c) => c.kind)).toEqual(['dictionary', 'field']);
    expect(cells[0].kind === 'dictionary' && cells[0].entries.map(([k]) => k)).toEqual(['po', 'order_id']);
  });

  it('groups consecutive column-group fields in two-column layout', () => {
    const schema = {
      properties: {
        left: { 'x-lt-column-group': 'qty' },
        right: { 'x-lt-column-group': 'qty' },
        notes: {},
      },
    };
    const cells = partitionCells(entries({ left: 1, right: 1, notes: '' }), schema, null, 'two-column');
    expect(cells.map((c) => c.kind)).toEqual(['column-group', 'field']);
    expect(cells[0].kind === 'column-group' && cells[0].entries.length).toBe(2);
  });

  it('groups a run of same-named fields in split layout and leaves the rest as fields', () => {
    const schema = {
      properties: {
        doc: { 'x-lt-widget': 'document' },
        right: { 'x-lt-column-group': 'eyes' },
        left: { 'x-lt-column-group': 'eyes' },
        pd: { type: 'number' },
        notes: {},
      },
    };
    const cells = partitionCells(entries({ doc: '', right: 1, left: 2, pd: 62, notes: '' }), schema, null, 'split');
    expect(cells.map((c) => c.kind)).toEqual(['field', 'column-group', 'field', 'field']);
    expect(cells[1].kind === 'column-group' && cells[1].entries.map(([k]) => k)).toEqual(['right', 'left']);
  });

  it('starts a new split cell when the group name changes', () => {
    const schema = {
      properties: {
        a: { 'x-lt-column-group': 'one' },
        b: { 'x-lt-column-group': 'one' },
        c: { 'x-lt-column-group': 'two' },
      },
    };
    const cells = partitionCells(entries({ a: 1, b: 2, c: 3 }), schema, null, 'split');
    expect(cells.map((c) => c.kind === 'column-group' && c.name)).toEqual(['one', 'two']);
  });

  it('partitions a split form without column groups exactly as before', () => {
    const schema = { properties: { doc: { 'x-lt-widget': 'document' }, a: {}, b: {} } };
    const fields = entries({ doc: '', a: 1, b: 2 });
    expect(partitionCells(fields, schema, null, 'split')).toEqual(partitionCells(fields, schema, null, undefined));
  });

  it('ignores column groups outside two-column and split layouts', () => {
    const schema = {
      properties: {
        left: { 'x-lt-column-group': 'qty' },
        right: { 'x-lt-column-group': 'qty' },
      },
    };
    const cells = partitionCells(entries({ left: 1, right: 1 }), schema, null, undefined);
    expect(cells.map((c) => c.kind)).toEqual(['field', 'field']);
  });

  it('separates column groups with different names', () => {
    const schema = {
      properties: {
        a: { 'x-lt-column-group': 'one' },
        b: { 'x-lt-column-group': 'two' },
      },
    };
    const cells = partitionCells(entries({ a: 1, b: 2 }), schema, null, 'two-column');
    expect(cells.map((c) => c.kind)).toEqual(['column-group', 'column-group']);
  });
});

describe('sectionOptionsFor', () => {
  it('returns options for a named section and undefined otherwise', () => {
    const schema = { 'x-lt-section-options': { Facts: { display: 'dictionary', columns: 1 } } };
    expect(sectionOptionsFor(schema, 'Facts')).toEqual({ display: 'dictionary', columns: 1 });
    expect(sectionOptionsFor(schema, 'Missing')).toBeUndefined();
    expect(sectionOptionsFor(schema, null)).toBeUndefined();
  });
});


describe('declaredKind', () => {
  it('the declared type wins; the runtime value decides only when none is declared', () => {
    expect(declaredKind({ type: 'number' }, '')).toBe('number');
    expect(declaredKind({ type: 'boolean' }, '')).toBe('boolean');
    expect(declaredKind(undefined, [1])).toBe('array');
    expect(declaredKind(undefined, null)).toBe('null');
    expect(declaredKind({ type: ['string', 'null'] }, 'x')).toBe('string');
    expect(declaredKind(undefined, { a: 1 })).toBe('object');
  });
});
