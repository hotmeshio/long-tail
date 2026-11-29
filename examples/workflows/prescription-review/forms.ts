/**
 * Prescription-review role interface, the reference example for paired
 * values beside a document (docs/hitl/x-lt-layout.md):
 *
 *   - x-lt-layout "split": the signed prescription stays in a pane beside
 *     the fields
 *   - x-lt-column-group "eyes": each measure renders left | right on one row
 *     in the field half, and stacks when that half is narrow
 *   - x-lt-confidence and x-lt-bind as in document-intake: proposals and
 *     scores follow the payload's right/left paths
 */

export const PRESCRIPTION_ROLE = 'prescription-verifier';

export const PRESCRIPTION_SCHEMA_VERSION = 1;

export const DECISIONS = [
  { value: 'approve', label: 'Confirm' },
  { value: 'reject', label: 'Ask for a clearer copy' },
] as const;

export interface EyeMeasures {
  sphere: number;
  cylinder: number;
  axis: number;
  add: number;
}

/** The payload the workflow receives once a person verifies the prescription. */
export interface PrescriptionReviewV1 {
  right: EyeMeasures;
  left: EyeMeasures;
  pd: number;
  decision: (typeof DECISIONS)[number]['value'];
  reason?: string;
  notes?: string;
}

const MEASURES = [
  { key: 'sphere', title: 'Sphere', description: 'Diopters, signed.' },
  { key: 'cylinder', title: 'Cylinder', description: 'Diopters, signed.' },
  { key: 'axis', title: 'Axis', description: 'Degrees, 1 to 180.' },
  { key: 'add', title: 'Add', description: 'Near addition, diopters.' },
] as const;

const SIDES = [{ key: 'left', title: 'Left' }, { key: 'right', title: 'Right' }] as const;

const fieldKey = (side: string, measure: string) => `${side}${measure[0].toUpperCase()}${measure.slice(1)}`;

/** leftSphere, rightSphere, leftCylinder, ...: left then right for each measure, so each row starts with left. */
export const EYE_FIELDS = MEASURES.flatMap((m) => SIDES.map((s) => fieldKey(s.key, m.key)));

const eyeProperties = Object.fromEntries(MEASURES.flatMap((m) => SIDES.map((s) => [
  fieldKey(s.key, m.key),
  {
    type: 'number',
    title: `${s.title} ${m.title.toLowerCase()}`,
    description: m.description,
    'x-lt-bind': `${s.key}.${m.key}`,
    'x-lt-column-group': 'eyes',
  },
])));

export const PRESCRIPTION_FORM_SCHEMA = {
  title: 'Prescription',
  description: 'Check each value against the signed prescription, left eye beside right.',
  'x-lt-layout': 'split',
  'x-lt-confidence': {
    tranches: [
      { below: 0.6, label: 'Low', tone: 'error' },
      { below: 0.85, label: 'Check', tone: 'warning' },
    ],
    facets: true,
  },
  'x-lt-order': ['prescription', 'orderId', 'confidence', 'summary', ...EYE_FIELDS, 'pd', 'decision', 'reason', 'notes'],
  required: ['decision', 'reason'],
  properties: {
    prescription: {
      type: 'string',
      title: 'Prescription',
      description: 'The signed prescription as received.',
      'x-lt-widget': 'document',
      'x-lt-source': 'file.prescription',
    },
    orderId: { type: 'string', title: 'Order', readOnly: true, 'x-lt-confidence': false },
    confidence: { type: 'number', title: 'Confidence', readOnly: true, 'x-lt-confidence': false },
    summary: { type: 'string', title: 'Summary', readOnly: true, 'x-lt-confidence': false },
    ...eyeProperties,
    pd: { type: 'number', title: 'PD', description: 'Pupillary distance, millimeters.' },
    decision: {
      type: 'string',
      title: 'Decision',
      'x-lt-options': DECISIONS.map((d) => ({ ...d })),
      'x-lt-confidence': false,
    },
    reason: {
      type: 'string',
      format: 'textarea',
      title: 'Reason',
      description: 'What is unreadable or missing.',
      default: '',
      'x-lt-showIf': 'resolver.decision=reject',
      'x-lt-confidence': false,
    },
    notes: {
      type: 'string',
      format: 'textarea',
      title: 'Notes',
      default: '',
      maxLength: 500,
      'x-lt-confidence': false,
    },
  },
};
