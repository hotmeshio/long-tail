import { describe, it, expect } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import type { RetentionTargetSurvey } from '../../../../../api/retention';
import { TargetReview } from '../cleanup/TargetReview';
import { POLICY } from './fixtures';

const ESCALATIONS = POLICY.targets.find((t) => t.target === 'escalations')!;

const SURVEY: RetentionTargetSurvey = {
  target: 'escalations',
  before: '2026-05-28T12:00:00Z',
  asOf: '2026-11-28T12:00:00Z',
  includeDeadLettered: false,
  eligible: 140,
  oldest: '2026-03-01T00:00:00Z',
  newest: '2026-05-27T00:00:00Z',
  protected: { pending: 1_524, newerThanCutoffEnded: 61, openReference: 2 },
  histogram: [{ bucket: '2026-03-02T00:00:00Z', count: 140 }],
  byRole: [{ entity: 'reviewer', count: 90 }, { entity: null, count: 50 }],
  estimatedBytes: 300_000,
  tables: [{ table: 'public.hmsh_escalations', liveRows: 2_400, deadRows: 12, totalBytes: 6_000_000, indexBytes: 2_000_000, lastAutovacuum: null, lastAutoanalyze: null }],
};

describe('TargetReview for escalations', () => {
  it('counts ended escalations and names why the rest stay', () => {
    render(<TargetReview survey={SURVEY} policy={ESCALATIONS} rehearsal={undefined} />);
    expect(screen.getByText('Ended escalations')).toBeInTheDocument();
    expect(screen.getByText(/escalations to delete/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Details/ }));
    for (const reason of ['Still pending', 'Ended after the cutoff', 'Outcome awaiting delivery']) {
      expect(screen.getByText(reason)).toBeInTheDocument();
    }
  });

  it('lists top roles and notes the shared table', () => {
    render(<TargetReview survey={SURVEY} policy={ESCALATIONS} rehearsal={undefined} />);
    fireEvent.click(screen.getByRole('button', { name: /Details/ }));
    const roles = screen.getByText('Top roles').parentElement!;
    expect(within(roles).getByText('reviewer')).toBeInTheDocument();
    expect(within(roles).getByText('no role')).toBeInTheDocument();
    expect(screen.queryByText('Top entities')).not.toBeInTheDocument();
    expect(screen.getByText(/Every app shares this table/)).toBeInTheDocument();
    expect(screen.queryByText('Dead letters')).not.toBeInTheDocument();
  });
});
