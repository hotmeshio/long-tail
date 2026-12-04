import { describe, it, expect } from 'vitest';

import { resolveSocketCorsOrigins } from '../../start/socket-origins';
import type { LTStartConfig } from '../../types/startup';

const base = {} as LTStartConfig;

describe('resolveSocketCorsOrigins', () => {
  it('allows any origin when nothing is configured', () => {
    expect(resolveSocketCorsOrigins(base, '')).toBeUndefined();
  });

  it('reads a comma-separated env list', () => {
    expect(resolveSocketCorsOrigins(base, ' https://a.example , https://b.example ,')).toEqual(['https://a.example', 'https://b.example']);
  });

  it('prefers the start config list over the env', () => {
    const startConfig = { server: { socketCorsOrigins: ['https://c.example'] } } as LTStartConfig;
    expect(resolveSocketCorsOrigins(startConfig, 'https://a.example')).toEqual(['https://c.example']);
  });
});
