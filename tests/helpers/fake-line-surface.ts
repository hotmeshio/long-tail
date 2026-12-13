import type { LineDef } from '../../lib/machines/line';
import type { DeclareOutcome, LineSurface } from '../../services/machines/surface';

/** A surface that records what the registry asked it to run, for tests of registry writes. */
export function fakeLineSurface(): LineSurface & { declared: LineDef[]; retired: string[] } {
  const declared: LineDef[] = [];
  const retired: string[] = [];
  return {
    declared,
    retired,
    async declare(line: LineDef): Promise<DeclareOutcome> {
      declared.push(line);
      return 'refreshed';
    },
    async retire(siteId: string, lineId: string): Promise<boolean> {
      retired.push(`${siteId}/${lineId}`);
      return true;
    },
  } as unknown as LineSurface & { declared: LineDef[]; retired: string[] };
}
