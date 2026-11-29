import { describe, it, expect, vi, beforeEach } from 'vitest';
import { PDFDocument } from 'pdf-lib';

const upload = vi.fn();
vi.mock('../../sdk', () => ({ createClient: () => ({ files: { upload } }) }));

import {
  buildPrescriptionPdf,
  extractPrescription,
  recordPrescription,
  stagePrescription,
  SAMPLE_PRESCRIPTION,
} from '../../examples/workflows/prescription-review/activities';
import { EYE_FIELDS, PRESCRIPTION_FORM_SCHEMA, type PrescriptionReviewV1 } from '../../examples/workflows/prescription-review/forms';
import { buildFormReview, readConfidenceSpec } from '../../shared/form-validation/x-lt-confidence';
import { formSchemaTokenError, validateResolverPayload } from '../../shared/form-validation';
import { mapPayloadToForm } from '../../shared/form-validation/x-lt-bind';
import { assertFileRefs } from '../../types/escalation';

const SCHEMA = PRESCRIPTION_FORM_SCHEMA as Record<string, any>;

const VERIFIED: PrescriptionReviewV1 = {
  right: SAMPLE_PRESCRIPTION.right,
  left: SAMPLE_PRESCRIPTION.left,
  pd: SAMPLE_PRESCRIPTION.pd,
  decision: 'approve',
  reason: '',
  notes: '',
};

beforeEach(() => {
  upload.mockReset();
  upload.mockResolvedValue({ status: 200, data: {} });
});

describe('prescription-review example', () => {
  it('stores the prescription through the SDK as a valid file ref', async () => {
    const refs = await stagePrescription('RX-7');
    expect(() => assertFileRefs(refs)).not.toThrow();
    expect(refs.map((r) => r.as)).toEqual(['prescription']);
    expect(upload.mock.calls[0][0].path).toBe('examples/prescription-review/RX-7/prescription.pdf');
  });

  it('fails loudly when storage refuses the prescription', async () => {
    upload.mockResolvedValueOnce({ status: 500, error: 'bucket unavailable' });
    await expect(stagePrescription('RX-8')).rejects.toThrow(/bucket unavailable/);
  });

  it('builds a one-page prescription PDF', async () => {
    const pdf = await PDFDocument.load(await buildPrescriptionPdf('RX-9'));
    expect(pdf.getPageCount()).toBe(1);
  });

  it('splits with a document and groups the eight eye fields left then right', () => {
    expect(formSchemaTokenError(SCHEMA)).toBeNull();
    expect(SCHEMA['x-lt-layout']).toBe('split');
    expect(EYE_FIELDS).toEqual(['leftSphere', 'rightSphere', 'leftCylinder', 'rightCylinder', 'leftAxis', 'rightAxis', 'leftAdd', 'rightAdd']);
    for (const key of EYE_FIELDS) expect(SCHEMA.properties[key]['x-lt-column-group'], key).toBe('eyes');
    const order = SCHEMA['x-lt-order'] as string[];
    expect(order.slice(order.indexOf('leftSphere'), order.indexOf('leftSphere') + 8)).toEqual(EYE_FIELDS);
    expect(order.slice(-2)).toEqual(['reason', 'notes']);
  });

  it('scores the bound eye values into the form\'s tranches', async () => {
    const { values, confidence } = await extractPrescription('RX-1');
    const form = mapPayloadToForm(values, SCHEMA);
    expect(form.leftAxis).toBe(64);
    const review = buildFormReview(readConfidenceSpec(SCHEMA)!, SCHEMA, { envelope: { formDefaults: values, confidence } }, form);
    expect(review.leftAxis.tranche?.label).toBe('Low');
    expect(review.leftSphere.tranche?.label).toBe('Check');
    expect(review.pd.tranche?.label).toBe('Low');
    expect(review.rightSphere.tranche).toBeUndefined();
  });

  it('accepts the verified payload and requires a reason only when asking for a clearer copy', () => {
    expect(validateResolverPayload(SCHEMA, VERIFIED as unknown as Record<string, unknown>)).toEqual([]);
    const rejected = { ...VERIFIED, decision: 'reject', reason: '' };
    expect(validateResolverPayload(SCHEMA, rejected).map((e) => e.field)).toEqual(['reason']);
  });

  it('records the verified prescription', async () => {
    const result = await recordPrescription(VERIFIED);
    expect(result).toMatchObject({ approved: true, pd: 63, left: { axis: 69 } });
  });
});
