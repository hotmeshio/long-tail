/**
 * The form a row carries for itself, in place of its role's form. A row may
 * embed one in two places: `metadata.form_schema`, the original location,
 * which always wins, or `envelope.form_schema`, which stays off the indexed
 * metadata. Null when the row embeds none, so the role's form applies.
 */

import { formSchemaTokenError } from './form-schema-tokens';

/** The key an embedded form sits under, in metadata or the envelope. */
export const EMBEDDED_FORM_KEY = 'form_schema';

type FormSchema = Record<string, any>;

function isObject(value: unknown): value is FormSchema {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function envelopeObject(envelope: unknown): Record<string, unknown> | null {
  if (isObject(envelope)) return envelope;
  if (typeof envelope !== 'string' || !envelope) return null;
  try {
    const parsed = JSON.parse(envelope);
    return isObject(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

/** The row's embedded form: metadata first, then the envelope (an object or its JSON string). */
export function embeddedFormSchema(
  row: { metadata?: unknown; envelope?: unknown } | null | undefined,
): FormSchema | null {
  if (!row) return null;
  const legacy = isObject(row.metadata) ? row.metadata[EMBEDDED_FORM_KEY] : undefined;
  if (legacy && typeof legacy === 'object') return legacy as FormSchema;
  const embedded = envelopeObject(row.envelope)?.[EMBEDDED_FORM_KEY];
  return isObject(embedded) ? embedded : null;
}

/** Why a form cannot be embedded on a row (not a schema object, or a malformed list token); null when it can. */
export function embeddedFormError(schema: unknown): string | null {
  if (!isObject(schema)) return 'formSchema is a JSON Schema object';
  if (!isObject(schema.properties)) return 'formSchema needs properties';
  const token = formSchemaTokenError(schema);
  return token ? `formSchema: ${token}` : null;
}
