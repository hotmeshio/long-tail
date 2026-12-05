import { describe, it, expect, afterEach } from 'vitest';

import { getSettings } from '../../api/settings';
import { startBrokers, stopBrokers } from '../../services/broker';

afterEach(() => stopBrokers());

const clientFor = () => {
  throw new Error('a read-only container builds no client');
};

describe('settings and brokers', () => {
  it('has no brokers block when start() declared none', async () => {
    const settings = await getSettings();
    expect(settings.status).toBe(200);
    expect(settings.data).not.toHaveProperty('brokers');
  });

  it('counts the declared brokers, on a container that only reads too', async () => {
    const run = async () => undefined;
    await startBrokers({ brokers: [{ name: 'print', run }, { name: 'gantry', run }], readonly: true, clientFor });
    const settings = await getSettings();
    expect(settings.data.brokers).toEqual({ declared: 2 });
  });

  it('drops the block once the brokers stop', async () => {
    await startBrokers({ brokers: [{ name: 'print', run: async () => undefined }], readonly: true, clientFor });
    await stopBrokers();
    expect((await getSettings()).data).not.toHaveProperty('brokers');
  });
});
