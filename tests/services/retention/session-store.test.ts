import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../../../lib/db', async () => (await import('../../helpers/retention-harness')).db);

import { insertSession, requestCommand, rowToSession } from '../../../services/retention/session-store';
import { initialProgress } from '../../../services/retention/session-state';
import { planPayload } from '../../helpers/retention-fixtures';
import { resetHarness, tables } from '../../helpers/retention-harness';

beforeEach(() => resetHarness());

const newSession = (id: string, planId = 'abc123def456', status: any = 'running') => {
  const plan = planPayload({ id: planId });
  return { id, kind: 'manual' as const, scheduleId: null, plan, status, pauseReason: null, pacing: {}, progress: initialProgress(plan), startedBy: 'u1' };
};

describe('retention session store', () => {
  it('maps a row to the public session, hiding watermarks', async () => {
    const session = await insertSession(newSession('00000000-0000-4000-8000-000000000001'));
    const row = tables.sessions.get(session.id);
    row.progress.targets[0].watermark = { at: 'x', id: '9' };
    const mapped = rowToSession(row);
    expect(mapped.targets[0]).not.toHaveProperty('watermark');
    expect(mapped).toMatchObject({ kind: 'manual', status: 'running', totals: { planned: 100, deleted: 0 }, requestedCommand: null, resumable: false });
  });

  it('refuses a second active session and a repeated plan with 409', async () => {
    await insertSession(newSession('00000000-0000-4000-8000-000000000001'));
    await expect(insertSession(newSession('00000000-0000-4000-8000-000000000002', 'otherplan001'))).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/another retention session/) });
    await expect(insertSession(newSession('00000000-0000-4000-8000-000000000003', 'abc123def456', 'skipped'))).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/already ran/) });
  });

  it('records a skipped session beside an active one, finished at insert', async () => {
    await insertSession(newSession('00000000-0000-4000-8000-000000000001'));
    const skipped = await insertSession(newSession('00000000-0000-4000-8000-000000000002', 'otherplan001', 'skipped'));
    expect(skipped.status).toBe('skipped');
    expect(skipped.finishedAt).not.toBeNull();
  });

  it('marks an interrupted session with rows left resumable', () => {
    expect(rowToSession({ ...tables.sessions.get('missing'), id: 'i', status: 'interrupted', planned: 10, deleted: 4, attributes_deleted: 0, batches: 1, as_of: new Date(), started_at: new Date(), updated_at: new Date(), progress: null }).resumable).toBe(true);
  });

  it('takes only the commands a status allows', async () => {
    await insertSession(newSession('00000000-0000-4000-8000-000000000001'));
    expect(await requestCommand('00000000-0000-4000-8000-000000000001', 'resume')).toBeNull();
    expect((await requestCommand('00000000-0000-4000-8000-000000000001', 'pause'))!.requestedCommand).toBe('pause');
  });
});
