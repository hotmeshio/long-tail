import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

vi.mock('../../../api/users', () => ({
  useUserName: () => ({ data: { display_name: 'Review Agent', email: null, external_id: 'agent' } }),
}));

import { ReleaseReading, readReleaseReading } from '../ReleaseReading';

describe('ReleaseReading', () => {
  it('reads a reading from row metadata and ignores anything else', () => {
    expect(readReleaseReading({ reading: { note: 'x' } })).toEqual({ note: 'x' });
    expect(readReleaseReading({ reading: 'x' })).toBeNull();
    expect(readReleaseReading({ orderId: 'A1' })).toBeNull();
    expect(readReleaseReading(null)).toBeNull();
  });

  it('shows who left it, the note, the proposal and the evidence', () => {
    render(
      <ReleaseReading
        reading={{ by: 'agent-1', note: 'Date is unclear', payload: { decision: 'approve' }, evidence: [{ quote: 'signed 3/4' }] }}
        outcome="overridden"
      />,
    );
    expect(screen.getByText(/Left by Review Agent/)).toBeTruthy();
    expect(screen.getByText('Date is unclear')).toBeTruthy();
    expect(screen.getByText('Proposed')).toBeTruthy();
    expect(screen.getByText('Evidence')).toBeTruthy();
    expect(screen.getByText(/overridden/)).toBeTruthy();
  });

  it('a note alone shows no proposal or evidence', () => {
    render(<ReleaseReading reading={{ note: 'No answer found' }} />);
    expect(screen.getByText('No answer found')).toBeTruthy();
    expect(screen.queryByText('Proposed')).toBeNull();
    expect(screen.queryByText('Evidence')).toBeNull();
  });
});
