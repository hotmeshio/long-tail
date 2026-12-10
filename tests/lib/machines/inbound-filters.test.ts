import { describe, expect, it } from 'vitest';

import { genericCodec, inboundFilters, type LineCodec } from '../../../lib/machines/protocol';

describe('inboundFilters', () => {
  it('subscribes a line to its machines’ event and telemetry channels, never its command channel', () => {
    const filters = inboundFilters(genericCodec({ root: 'line/v1' }), 'site-1', 'line-1');
    expect(filters).toContain('line/v1/site-1/line-1/+/job');
    expect(filters).toContain('line/v1/site-1/line-1/+/telemetry');
    expect(filters.some((f) => f.endsWith('/cmd'))).toBe(false);
  });

  it('follows the codec’s own topic layout, and lists each filter once', () => {
    const codec = {
      ...genericCodec({ root: 'line/v1' }),
      channels: { events: ['events', 'telemetry'], telemetry: ['telemetry'], commands: ['commands'] },
      topicFor: (scope: { siteId?: string; lineId?: string; address?: string }, channel: string) =>
        `line/v1/${scope.siteId ?? '+'}/${scope.lineId ?? '+'}/${channel === 'commands' ? 'host-eqp' : 'eqp-host'}/${scope.address ?? '+'}/${channel}`,
    } as LineCodec;
    expect(inboundFilters(codec, 'site-1', 'line-01')).toEqual(['line/v1/site-1/line-01/eqp-host/+/events', 'line/v1/site-1/line-01/eqp-host/+/telemetry']);
  });
});
