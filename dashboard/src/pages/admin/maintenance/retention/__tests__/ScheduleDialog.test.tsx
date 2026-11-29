import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import type { RetentionSchedulePreview } from '../../../../../api/retention';
import { COMPLETED_SESSION, POLICY, SCHEDULE } from './fixtures';

const createMutate = vi.fn();
const updateMutate = vi.fn();
const PREVIEW: RetentionSchedulePreview = {
  appId: 'durable',
  scope: COMPLETED_SESSION.scope,
  cron: '0 8 * * *',
  cadence: 'Daily at 08:00 UTC',
  nextRuns: ['2026-11-29T08:00:00Z', '2026-11-30T08:00:00Z', '2026-12-01T08:00:00Z'],
  maxRowsPerRun: 250_000,
  confirmPhrase: 'SCHEDULE Jobs > 90d · Worker > 90d DAILY',
  problems: [],
};
let preview: RetentionSchedulePreview = PREVIEW;
const previewBodies: unknown[] = [];

vi.mock('../../../../../api/retention', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useRetentionSchedulePreview: (body: unknown) => {
    previewBodies.push(body);
    return { data: body ? preview : undefined, error: null };
  },
  useCreateRetentionSchedule: () => ({ mutate: createMutate, isPending: false, error: null }),
  useUpdateRetentionSchedule: () => ({ mutate: updateMutate, isPending: false, error: null }),
}));

import { ScheduleDialog } from '../schedules/ScheduleDialog';

describe('ScheduleDialog', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    preview = PREVIEW;
    previewBodies.length = 0;
  });

  it('prefills from the session and previews the cadence with next runs', () => {
    render(<ScheduleDialog target={{ kind: 'create', session: COMPLETED_SESSION }} policy={POLICY} onClose={vi.fn()} />);
    expect(screen.getByLabelText('Name')).toHaveValue('Jobs > 90d · Worker > 90d cleanup');
    expect(screen.getByText('Daily at 08:00 UTC')).toBeInTheDocument();
    expect(screen.getAllByRole('listitem').length).toBeGreaterThanOrEqual(3);
    expect(previewBodies[previewBodies.length - 1]).toMatchObject({ sessionId: 'session-0', appId: 'durable' });
  });

  it('saves only after the phrase matches', () => {
    render(<ScheduleDialog target={{ kind: 'create', session: COMPLETED_SESSION }} policy={POLICY} onClose={vi.fn()} />);
    const save = screen.getByRole('button', { name: 'Save schedule' });
    expect(save).toBeDisabled();
    fireEvent.change(screen.getByLabelText(/Confirmation/), { target: { value: 'schedule jobs > 90d · worker > 90d daily' } });
    expect(save).toBeEnabled();
    fireEvent.click(save);
    expect(createMutate).toHaveBeenCalledWith(
      expect.objectContaining({ sessionId: 'session-0', confirm: 'schedule jobs > 90d · worker > 90d daily', maxRowsPerRun: 250_000 }),
      expect.anything(),
    );
  });

  it('shows problems and holds the phrase while the draft is invalid', () => {
    render(<ScheduleDialog target={{ kind: 'create', session: COMPLETED_SESSION }} policy={POLICY} onClose={vi.fn()} />);
    fireEvent.change(screen.getByLabelText('Rows per run, at most'), { target: { value: '5' } });
    expect(screen.getByText(/per-run cap/)).toBeInTheDocument();
    expect(screen.getByLabelText(/Confirmation/)).toBeDisabled();
  });

  it('surfaces server problems from the preview', () => {
    preview = { ...PREVIEW, problems: ['jobs: inside the 30-day floor'] };
    render(<ScheduleDialog target={{ kind: 'create', session: COMPLETED_SESSION }} policy={POLICY} onClose={vi.fn()} />);
    expect(screen.getByText('jobs: inside the 30-day floor')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save schedule' })).toBeDisabled();
  });

  it('edits an existing schedule with a patch', () => {
    render(<ScheduleDialog target={{ kind: 'edit', schedule: SCHEDULE }} policy={POLICY} onClose={vi.fn()} />);
    expect(screen.getByLabelText('Name')).toHaveValue('Nightly jobs cleanup');
    fireEvent.change(screen.getByLabelText(/Confirmation/), { target: { value: PREVIEW.confirmPhrase } });
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(updateMutate).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'schedule-1', patch: expect.objectContaining({ confirm: PREVIEW.confirmPhrase }) }),
      expect.anything(),
    );
  });
});
