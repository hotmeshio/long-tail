import { describe, expect, it } from 'vitest';

import { WatchBook, type WatchTrack } from '../../../services/machines/gateway/watch/book';

const track = (id: string, machineId = 'm1'): WatchTrack => ({ id, machineId, spec: { max: 1 }, aggregate: {}, taken: new Set(), recent: [], createdAt: 0, openedAt: 0 });

describe('the watch book', () => {
  it('tracks open watches by machine and remembers the ones that ended', () => {
    const book = new WatchBook();
    book.add(track('w1'));
    book.add(track('w2', 'm2'));
    expect(book.on('m1').map((w) => w.id)).toEqual(['w1']);
    book.end('w1');
    expect(book.get('w1')).toBeUndefined();
    expect(book.known('w1')).toBe(true);
    expect(book.all().map((w) => w.id)).toEqual(['w2']);
  });

  it('gives a watch read back after a takeover the keys it held', () => {
    const book = new WatchBook();
    book.preload('w1', ['seed', 'started']);
    const w = track('w1');
    book.add(w);
    expect([...w.taken]).toEqual(['seed', 'started']);
  });

  it('reads each event once per watch, and remembers when the gateway first heard it', () => {
    const book = new WatchBook();
    const w = track('w1');
    expect(book.firstRead(w, 'e1')).toBe(true);
    expect(book.firstRead(w, 'e1')).toBe(false);
    expect(book.firstHeard('m1', 'e1', 100)).toBe(100);
    expect(book.firstHeard('m1', 'e1', 200)).toBe(100);
  });

  it('copies deeply', () => {
    const book = new WatchBook();
    book.add(track('w1'));
    book.view('m1').alarms.add('A-1');
    const copy = book.clone();
    copy.get('w1')!.taken.add('seed');
    copy.view('m1').alarms.clear();
    expect(book.get('w1')!.taken.size).toBe(0);
    expect(book.view('m1').alarms.size).toBe(1);
  });
});
