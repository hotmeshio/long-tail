import { describe, it, expect, afterEach } from 'vitest';

import { fleetProvision, registerFleetProvisions } from '../../../services/machines/fleet-provision';

afterEach(() => registerFleetProvisions({}));

describe('fleetProvision', () => {
  it('answers the workflow code names for the fleet', () => {
    registerFleetProvisions({ 'site-1/printer': 'provisionMachine' });
    expect(fleetProvision('site-1', 'printer')).toBe('provisionMachine');
  });

  it('answers null for a fleet code names none for, and on another site', () => {
    registerFleetProvisions({ 'site-1/printer': 'provisionMachine' });
    expect(fleetProvision('site-1', 'gantry')).toBeNull();
    expect(fleetProvision('site-2', 'printer')).toBeNull();
  });

  it('replaces the whole map on each registration', () => {
    registerFleetProvisions({ 'site-1/printer': 'provisionMachine' });
    registerFleetProvisions({ 'site-1/gantry': 'provisionGantry' });
    expect(fleetProvision('site-1', 'printer')).toBeNull();
    expect(fleetProvision('site-1', 'gantry')).toBe('provisionGantry');
  });
});
