/** The Invoke page and the query params it opens from: the workflow, and the values its form starts at. */
export const INVOKE_PATH = '/workflows/durable/invoke';
export const INVOKE_TYPE_PARAM = 'type';
export const INVOKE_INPUT_PARAM = 'input';

/** Invoke opened on one workflow, its form starting at `input` for the fields that take them. */
export function invokeUrl(workflowType: string, input?: Record<string, unknown>): string {
  const params = new URLSearchParams({ [INVOKE_TYPE_PARAM]: workflowType });
  if (input && Object.keys(input).length) params.set(INVOKE_INPUT_PARAM, JSON.stringify(input));
  return `${INVOKE_PATH}?${params.toString()}`;
}

/** The form's starting values from the URL: a JSON object, else none. */
export function parseInvokeInput(raw: string | null): Record<string, unknown> | undefined {
  if (!raw) return undefined;
  try {
    const value: unknown = JSON.parse(raw);
    return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined;
  } catch {
    return undefined;
  }
}
