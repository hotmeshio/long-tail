import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';

import { createClient } from '../../../sdk';
import type { EscalationFileRef } from '../../../types/escalation';
import type { EyeMeasures, PrescriptionReviewV1 } from './forms';

const STORAGE_PREFIX = 'examples/prescription-review';

/** What the sample prescription says; the extraction misreads the left axis and the PD. */
export const SAMPLE_PRESCRIPTION: { right: EyeMeasures; left: EyeMeasures; pd: number } = {
  right: { sphere: -2.25, cylinder: -0.75, axis: 90, add: 1.5 },
  left: { sphere: -1.75, cylinder: -0.5, axis: 69, add: 1.5 },
  pd: 63,
};

const signed = (n: number) => (n > 0 ? `+${n.toFixed(2)}` : n.toFixed(2));

/** A one-page signed eyeglass prescription, as a scanned form would read. */
export async function buildPrescriptionPdf(orderId: string): Promise<Buffer> {
  const doc = await PDFDocument.create();
  doc.setTitle(`Prescription ${orderId}`);
  const page = doc.addPage([612, 792]);
  const regular = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const ink = rgb(0.1, 0.1, 0.12);
  const rule = rgb(0.75, 0.75, 0.78);

  page.drawText('ACME EYE CARE', { x: 56, y: 730, size: 20, font: bold, color: ink });
  page.drawText('Eyeglass Prescription', { x: 56, y: 706, size: 14, font: regular, color: ink });
  page.drawText(`Order ${orderId}`, { x: 440, y: 730, size: 9, font: regular, color: ink });

  const columns = ['', 'Sphere', 'Cylinder', 'Axis', 'Add'];
  columns.forEach((label, i) => page.drawText(label, { x: 56 + i * 100, y: 640, size: 9, font: bold, color: ink }));
  const rows: Array<[string, EyeMeasures]> = [['OD (right)', SAMPLE_PRESCRIPTION.right], ['OS (left)', SAMPLE_PRESCRIPTION.left]];
  rows.forEach(([label, eye], r) => {
    const y = 604 - r * 40;
    const cells = [label, signed(eye.sphere), signed(eye.cylinder), String(eye.axis), signed(eye.add)];
    cells.forEach((text, i) => page.drawText(text, { x: 56 + i * 100, y, size: 13, font: regular, color: ink }));
    page.drawLine({ start: { x: 56, y: y - 10 }, end: { x: 556, y: y - 10 }, thickness: 0.5, color: rule });
  });

  page.drawText('PD', { x: 56, y: 500, size: 9, font: bold, color: ink });
  page.drawText(`${SAMPLE_PRESCRIPTION.pd} mm`, { x: 56, y: 480, size: 13, font: regular, color: ink });

  page.drawText('Signature', { x: 56, y: 140, size: 8, font: regular, color: ink });
  page.drawText('R. Alvarez, OD', { x: 56, y: 116, size: 18, font: regular, color: ink });
  page.drawLine({ start: { x: 56, y: 110 }, end: { x: 300, y: 110 }, thickness: 0.5, color: rule });
  return Buffer.from(await doc.save());
}

/** Store the prescription the review shows. Writing the same key twice stores the same bytes. */
export async function stagePrescription(orderId: string): Promise<EscalationFileRef[]> {
  const lt = createClient({ auth: { userId: 'lt-system' } });
  const path = `${STORAGE_PREFIX}/${orderId}/prescription.pdf`;
  const stored = await lt.files.upload({ path, buffer: await buildPrescriptionPdf(orderId) });
  if (stored.status !== 200) throw new Error(`Storing ${path} failed: ${stored.error}`);
  return [{ path, as: 'prescription', name: `Prescription ${orderId}.pdf` }];
}

export interface PrescriptionExtraction {
  values: Record<string, unknown>;
  confidence: Record<string, unknown>;
}

/** What a document model returns for the sample: values in the payload's shape and a score per value. */
export async function extractPrescription(orderId: string): Promise<PrescriptionExtraction> {
  return {
    values: {
      orderId,
      confidence: 0.74,
      summary: 'Left axis and PD were hard to read on the scan.',
      right: { ...SAMPLE_PRESCRIPTION.right },
      left: { ...SAMPLE_PRESCRIPTION.left, axis: 64 },
      pd: 62,
    },
    confidence: {
      right: { sphere: 0.97, cylinder: 0.94, axis: 0.92, add: 0.95 },
      left: { sphere: 0.82, cylinder: 0.9, axis: 0.49, add: 0.95 },
      pd: 0.58,
    },
  };
}

/** Record the verified prescription. */
export async function recordPrescription(review: PrescriptionReviewV1) {
  return {
    approved: review.decision === 'approve',
    right: review.right,
    left: review.left,
    pd: review.pd,
    reason: review.reason || undefined,
    recordedAt: new Date().toISOString(),
  };
}
