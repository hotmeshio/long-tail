import { describe, it, expect } from 'vitest';
import { join } from 'path';

import { FACTORY_FLEET_PATH } from '../../../examples/workflows/machine-line/manifests';
import { learnedFleet, readFleet, readAddresses, withAddresses } from '../../../examples/workflows/machine-line/fleet';
import { clientIds } from '../../../lib/machines/line';

const ADDRESSES_PATH = join(__dirname, '../../../examples/workflows/machine-line/factory-fleet-addresses.json');

describe('the example line, with and without learned addresses', () => {
  it('gives each factory station its machine\'s permanent address, one address per machine', () => {
    const addresses = readAddresses(ADDRESSES_PATH)!;
    const line = readFleet(FACTORY_FLEET_PATH);
    expect(Object.keys(addresses).sort()).toEqual(line.machines.map((m) => m.machineId).sort());
    expect(new Set(Object.values(addresses)).size).toBe(line.machines.length);
    const machines = withAddresses(line, addresses);
    expect(machines.machines.every((m) => m.address === addresses[m.machineId])).toBe(true);
  });

  it('the gateway\'s view names stations only and learns every address', () => {
    const learned = learnedFleet(withAddresses(readFleet(FACTORY_FLEET_PATH), readAddresses(ADDRESSES_PATH)));
    expect(learned.addressing).toBe('learned');
    expect(learned.machines.some((m) => m.address)).toBe(false);
    expect(clientIds(learned)).toEqual([]);
  });

  it('without an addresses file the line is unchanged', () => {
    const line = readFleet(FACTORY_FLEET_PATH);
    expect(readAddresses(undefined)).toBeNull();
    expect(withAddresses(line, null)).toBe(line);
  });
});
