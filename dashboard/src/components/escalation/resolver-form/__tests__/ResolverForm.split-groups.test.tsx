import { screen } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import { renderWithProviders } from '../../../../test/render';
import { ResolverForm } from '../ResolverForm';

// x-lt-column-group in the field half of x-lt-layout "split": paired values
// sit 2-up beside the document, left then right, and every per-field affordance renders inside
// the grouped cell.

const LATER = new Date(Date.now() + 15 * 60_000).toISOString();

const eye = (side: 'right' | 'left', measure: string, title: string) => ({
  type: 'number',
  title,
  'x-lt-bind': `${side}.${measure}`,
  'x-lt-column-group': 'eyes',
});

const SCHEMA = {
  'x-lt-layout': 'split',
  'x-lt-confidence': {
    tranches: [
      { below: 0.6, label: 'Low', tone: 'error' },
      { below: 0.85, label: 'Check', tone: 'warning' },
    ],
    facets: true,
  },
  'x-lt-order': ['prescription', 'leftSphere', 'rightSphere', 'leftAxis', 'rightAxis', 'pd', 'notes'],
  required: ['leftAxis'],
  properties: {
    prescription: { type: 'string', title: 'Prescription', 'x-lt-widget': 'document', 'x-lt-source': 'file.prescription' },
    leftSphere: eye('left', 'sphere', 'Left sphere'),
    rightSphere: eye('right', 'sphere', 'Right sphere'),
    leftAxis: eye('left', 'axis', 'Left axis'),
    rightAxis: eye('right', 'axis', 'Right axis'),
    pd: { type: 'number', title: 'PD' },
    notes: { type: 'string', format: 'textarea', title: 'Notes', 'x-lt-confidence': false },
  },
};

const CTX = {
  escalation: { id: 'esc-1' },
  file: { prescription: { as: 'prescription', path: 'rx/1.png', name: 'rx.png', contentType: 'image/png', url: 'https://s3.test/rx.png?sig=1', expiresAt: LATER } },
  envelope: {
    formDefaults: { right: { sphere: -2.25, axis: 90 }, left: { sphere: -1.75, axis: 64 }, pd: 62 },
    confidence: { right: { sphere: 0.97, axis: 0.93 }, left: { sphere: 0.82, axis: 0.49 }, pd: 0.7 },
  },
};

const VALUES = { prescription: '', rightSphere: -2.25, leftSphere: -1.75, rightAxis: 90, leftAxis: 64, pd: 62, notes: '' };

function json(values: Record<string, unknown>, schema: Record<string, unknown> = SCHEMA) {
  return JSON.stringify({ ...values, _form_schema: schema });
}

const groupGrids = (container: HTMLElement) =>
  container.querySelectorAll('.\\@container > .grid[class*="@grp-cols:grid-cols-2"]');

const keysIn = (el: Element) =>
  [...el.querySelectorAll('[data-field-key]')].map((n) => n.getAttribute('data-field-key'));

describe('column groups in a split form', () => {
  it('renders the document pane and the grouped run in one 2-up container cell', () => {
    const { container } = renderWithProviders(<ResolverForm value={json(VALUES)} onChange={vi.fn()} escalationContext={CTX} />);
    expect(screen.getByTestId('document-prescription')).toBeInTheDocument();
    const grids = groupGrids(container);
    expect(grids).toHaveLength(1);
    expect(keysIn(grids[0])).toEqual(['leftSphere', 'rightSphere', 'leftAxis', 'rightAxis']);
    expect(grids[0].contains(screen.getByTestId('document-prescription'))).toBe(false);
  });

  it('keeps fields after the group outside it, one per row', () => {
    const { container } = renderWithProviders(<ResolverForm value={json(VALUES)} onChange={vi.fn()} escalationContext={CTX} />);
    const grid = groupGrids(container)[0];
    const notes = container.querySelector('textarea[data-field-key="notes"]');
    expect(notes).not.toBeNull();
    expect(grid.contains(notes)).toBe(false);
    expect(grid.contains(container.querySelector('[data-field-key="pd"]'))).toBe(false);
  });

  it('a grouped number field shows its confidence line and, once edited, what it was', () => {
    const { container } = renderWithProviders(
      <ResolverForm value={json({ ...VALUES, leftAxis: 69 })} onChange={vi.fn()} escalationContext={CTX} disabled />,
    );
    const grid = groupGrids(container)[0];
    expect(grid.contains(screen.getByTestId('review-tranche-leftSphere'))).toBe(true);
    expect(screen.getByTestId('review-tranche-leftSphere')).toHaveTextContent('Check· 82%');
    const was = screen.getByTestId('review-was-leftAxis');
    expect(grid.contains(was)).toBe(true);
    expect(was.querySelector('s')).toHaveTextContent('64');
    expect(was).toHaveTextContent('69');
  });

  it('a grouped required field shows its marker and its error inside the cell', () => {
    const { container } = renderWithProviders(
      <ResolverForm value={json({ ...VALUES, leftAxis: null })} onChange={vi.fn()} escalationContext={CTX} submitAttempted />,
    );
    const grid = groupGrids(container)[0];
    const field = grid.querySelector('[data-field-key="leftAxis"]')!.closest('.animate-\\[field-enter_0\\.2s_ease-out\\]')!;
    expect(field.querySelector('.text-status-error')).toHaveTextContent('*');
    expect(field.querySelector('[role="alert"]')).not.toBeNull();
  });

  it('a split form without column groups renders every field one per row, as before', () => {
    const plain = {
      ...SCHEMA,
      properties: Object.fromEntries(Object.entries(SCHEMA.properties).map(([k, v]) => {
        const { 'x-lt-column-group': _group, ...rest } = v as Record<string, unknown>;
        return [k, rest];
      })),
    };
    const { container } = renderWithProviders(<ResolverForm value={json(VALUES, plain)} onChange={vi.fn()} escalationContext={CTX} />);
    expect(screen.getByTestId('document-prescription')).toBeInTheDocument();
    expect(groupGrids(container)).toHaveLength(0);
    expect(container.querySelector('[data-field-key="leftAxis"]')).not.toBeNull();
  });
});
