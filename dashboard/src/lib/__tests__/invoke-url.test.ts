import { describe, it, expect } from 'vitest';
import { invokeUrl, parseInvokeInput } from '../invoke-url';

describe('invokeUrl', () => {
  it('opens Invoke on the workflow, with the form\'s starting values as JSON', () => {
    const url = new URL(invokeUrl('provisionMachine', { siteId: 'site-1', fleetId: 'printer' }), 'http://x');
    expect(url.pathname).toBe('/workflows/durable/invoke');
    expect(url.searchParams.get('type')).toBe('provisionMachine');
    expect(JSON.parse(url.searchParams.get('input')!)).toEqual({ siteId: 'site-1', fleetId: 'printer' });
  });

  it('leaves out empty values', () => {
    expect(invokeUrl('provisionMachine')).toBe('/workflows/durable/invoke?type=provisionMachine');
    expect(invokeUrl('provisionMachine', {})).toBe('/workflows/durable/invoke?type=provisionMachine');
  });
});

describe('parseInvokeInput', () => {
  it('reads a JSON object', () => {
    expect(parseInvokeInput('{"fleetId":"printer"}')).toEqual({ fleetId: 'printer' });
  });

  it('reads anything else as no values', () => {
    expect([parseInvokeInput(null), parseInvokeInput(''), parseInvokeInput('[1]'), parseInvokeInput('"x"'), parseInvokeInput('{bad')]).toEqual([undefined, undefined, undefined, undefined, undefined]);
  });
});
