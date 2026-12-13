import { describe, it, expect } from 'vitest';

import { DEMO_FLEET } from '../../../examples/workflows/machine-line/fleet';
import { validateLine, type LineDef } from '../../../lib/machines/line';
import { machineTagValues, machineTags, validateTagRules } from '../../../lib/machines/tags';

// A machine's tags, and the fleet's rules over them: which tags its rows carry
// as facets, and which tag tuples no two machines may share.

const [press, cut] = DEMO_FLEET.machines;
const fleet = (patch: Partial<LineDef>): LineDef => ({ ...DEMO_FLEET, ...patch });

describe('machine tags', () => {
  it('are the site, line, process and every attribute, keeping declared types or as text', () => {
    const machine = { ...press, line: 'line-01', attributes: { position: 3, cell: 'print' } };
    expect(machineTagValues('site-1', machine)).toEqual({ site: 'site-1', line: 'line-01', process: press.process, position: 3, cell: 'print' });
    expect(machineTags('site-1', machine)).toEqual({ site: 'site-1', line: 'line-01', process: press.process, position: '3', cell: 'print' });
  });
});

describe('fleet tag rules', () => {
  it('accept facets that name tags, and no facets at all', () => {
    expect(() => validateTagRules(fleet({ facets: ['line', 'cell', 'filament'] }))).not.toThrow();
    expect(() => validateTagRules(fleet({}))).not.toThrow();
  });

  it('refuse a facet that is not a tag name, or a key machine rows own', () => {
    expect(() => validateTagRules(fleet({ facets: ['line-id'] }))).toThrow(/not a tag name/);
    expect(() => validateTagRules(fleet({ facets: ['machineId'] }))).toThrow(/key machine rows own/);
    expect(() => validateTagRules(fleet({ facets: ['lineId'] }))).toThrow(/key machine rows own/);
    expect(() => validateTagRules(fleet({ facets: ['accumulate_count'] }))).toThrow(/key machine rows own/);
    expect(() => validateTagRules(fleet({ facets: 'line' as unknown as string[] }))).toThrow(/list tag names/);
  });

  it('refuse two machines that share a unique tuple, naming both', () => {
    const machines = [{ ...press, line: 'line-01', attributes: { position: 1 } }, { ...cut, line: 'line-01', attributes: { position: 1 } }];
    expect(() => validateTagRules(fleet({ unique: [['line', 'position']], machines }))).toThrow(/cut-01 and press-01 share line=line-01, position=1/);
  });

  it('allow the same values on different lines, and skip machines missing a key of the tuple', () => {
    const machines = [{ ...press, line: 'line-01', attributes: { position: 1 } }, { ...cut, line: 'line-02', attributes: { position: 1 } }];
    expect(() => validateTagRules(fleet({ unique: [['line', 'position']], machines }))).not.toThrow();
    const partial = [{ ...press, attributes: { position: 1 } }, { ...cut, attributes: { position: 1 } }];
    expect(() => validateTagRules(fleet({ unique: [['line', 'position']], machines: partial }))).not.toThrow();
  });

  it('refuse a unique declaration that is not a list of tuples', () => {
    expect(() => validateTagRules(fleet({ unique: [[]] }))).toThrow(/tag tuples/);
    expect(() => validateTagRules(fleet({ unique: ['line'] as unknown as string[][] }))).toThrow(/tag tuples/);
  });

  it('hold on every line validation', () => {
    const machines = [{ ...press, attributes: { bay: 2 } }, { ...cut, attributes: { bay: 2 } }];
    expect(() => validateLine(fleet({ unique: [['bay']], machines }))).toThrow(/share bay=2/);
  });
});
