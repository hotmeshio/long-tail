import { describe, it, expect } from 'vitest';

import { embeddedFormError, embeddedFormSchema } from '../../../shared/form-validation/embedded-form';

const LEGACY = { properties: { ack: { type: 'boolean' } } };
const ENVELOPE = { properties: { reason: { type: 'string' } } };

describe('embeddedFormSchema', () => {
  it('reads metadata.form_schema, the original location', () => {
    expect(embeddedFormSchema({ metadata: { form_schema: LEGACY } })).toBe(LEGACY);
  });

  it('reads envelope.form_schema from a JSON string or an object', () => {
    expect(embeddedFormSchema({ metadata: {}, envelope: JSON.stringify({ form_schema: ENVELOPE }) })).toEqual(ENVELOPE);
    expect(embeddedFormSchema({ metadata: null, envelope: { form_schema: ENVELOPE } })).toBe(ENVELOPE);
  });

  it('prefers metadata when a row embeds in both places', () => {
    expect(embeddedFormSchema({ metadata: { form_schema: LEGACY }, envelope: { form_schema: ENVELOPE } })).toBe(LEGACY);
  });

  it('is null when the row embeds none, so the role form applies', () => {
    expect(embeddedFormSchema({ metadata: { orderId: 'A-1' }, envelope: '{"formDefaults":{}}' })).toBeNull();
    expect(embeddedFormSchema({})).toBeNull();
    expect(embeddedFormSchema(null)).toBeNull();
  });

  it('ignores an envelope form that is not an object, and an unparseable envelope', () => {
    expect(embeddedFormSchema({ envelope: { form_schema: 'nope' } })).toBeNull();
    expect(embeddedFormSchema({ envelope: { form_schema: [ENVELOPE] } })).toBeNull();
    expect(embeddedFormSchema({ envelope: '{not json' })).toBeNull();
  });

  it('falls through to the envelope when metadata.form_schema is not an object', () => {
    expect(embeddedFormSchema({ metadata: { form_schema: '' }, envelope: { form_schema: ENVELOPE } })).toBe(ENVELOPE);
  });
});

describe('embeddedFormError', () => {
  it('accepts a form with properties', () => {
    expect(embeddedFormError(ENVELOPE)).toBeNull();
  });

  it('refuses a value that is not a form', () => {
    expect(embeddedFormError('form')).toMatch(/JSON Schema object/);
    expect(embeddedFormError({ title: 'x' })).toMatch(/needs properties/);
  });

  it('refuses a malformed list token', () => {
    const form = { properties: { tags: { type: 'array', 'x-lt-sortable': 'yes', items: { type: 'string' } } } };
    expect(embeddedFormError(form)).toMatch(/^formSchema: /);
  });
});
