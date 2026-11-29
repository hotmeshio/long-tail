import type { Types } from '@hotmeshio/hotmesh';
import type { RetentionGuardrailState, RetentionTargetProgress } from '../../types/retention';

/** The client surface retention uses: a connected `pg.Client` or pool client. */
export interface RetentionClient {
  query(text: string, values?: unknown[]): Promise<{ rows: any[]; rowCount?: number | null }>;
}

/** A dedicated client the caller ends. */
export interface RetentionDedicatedClient extends RetentionClient {
  end(): Promise<void>;
  on?(event: 'error' | 'end', listener: (...args: any[]) => void): unknown;
}

export interface RetentionActor {
  userId: string;
}

/** Per-target progress as stored: the public fields plus where the walk stands. */
export interface StoredTargetProgress extends RetentionTargetProgress {
  watermark: Types.RetentionWatermark | null;
}

/** The `progress` column. */
export interface StoredProgress {
  targets: StoredTargetProgress[];
  rate: { rowsPerSecond: number; lastBatchMs: number; batchSize: number };
  guardrails: RetentionGuardrailState[];
}
