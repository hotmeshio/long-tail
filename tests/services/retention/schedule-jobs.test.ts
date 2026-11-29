import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('@hotmeshio/hotmesh', async () => ({ Virtual: (await import('../../helpers/retention-harness')).virtual }));
vi.mock('../../../lib/db', async () => (await import('../../helpers/retention-harness')).db);

import {
  armScheduleJob, interruptScheduleJob, newScheduleJobId, onScheduleTick, resetScheduleJobs,
} from '../../../services/retention/schedule-jobs';
import { virtual } from '../../helpers/retention-harness';

beforeEach(() => {
  vi.clearAllMocks();
  resetScheduleJobs();
});

describe('retention schedule jobs', () => {
  it('mints prefixed job ids', () => {
    expect(newScheduleJobId()).toMatch(/^lt-retention-[0-9a-f-]{36}$/);
  });

  it('registers the tick worker on the first arm only', async () => {
    await armScheduleJob('job-a', '0 8 * * *');
    await armScheduleJob('job-b', '0 9 * * *');
    const [first, second] = virtual.cron.mock.calls.map((c: any[]) => c[0]);
    expect(first).toMatchObject({ topic: 'lt.retention.schedule', options: { id: 'job-a', interval: '0 8 * * *' } });
    expect(typeof first.callback).toBe('function');
    expect(second.callback).toBeUndefined();
  });

  it('hands a tick its job id', async () => {
    const handler = vi.fn(async () => {});
    onScheduleTick(handler);
    await armScheduleJob('job-a', '0 8 * * *');
    virtual.getContext.mockReturnValueOnce({ workflowId: 'job-a' });
    await (virtual.cron.mock.calls[0] as any[])[0].callback();
    expect(handler).toHaveBeenCalledWith('job-a');
  });

  it('interrupts a job and swallows a failure', async () => {
    await interruptScheduleJob('job-a');
    expect(virtual.interrupt).toHaveBeenCalledWith(expect.objectContaining({ topic: 'lt.retention.schedule', options: { id: 'job-a' } }));
    virtual.interrupt.mockRejectedValueOnce(new Error('gone'));
    await expect(interruptScheduleJob('job-b')).resolves.toBeUndefined();
  });
});
