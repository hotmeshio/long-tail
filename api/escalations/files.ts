import path from 'path';

import * as escalationService from '../../services/escalation';
import { claimSecondsLeft, readFileRefs, signFileRefs } from '../../services/escalation/file-links';
import { getStorageBackend } from '../../lib/storage';
import { mimeFromPath } from '../../lib/storage/mime';
import { config } from '../../modules/config';
import { normalizeFileRefPath, type EscalationFileRef } from '../../types/escalation';
import { assertReadAccess } from './helpers';
import type { LTApiResult, LTApiAuth } from '../../types/sdk';

/**
 * Sign an escalation's stored files.
 *
 * The refs on `envelope.files` ARE the grant: any user who may read the
 * escalation receives a time-limited link to exactly the files it names,
 * nothing else in storage. A link lives for the ref's `expiresIn` (else the
 * default), stretched to cover the reader's own live claim, within the
 * configured bounds. A ref that is malformed or cannot be signed answers
 * with `error`; the batch never fails.
 *
 * @param input.id: escalation UUID
 * @param auth: authenticated user context (must hold the escalation's role)
 * @returns `{ status: 200, data: { files: [{ as, path, name, contentType, url?, expiresAt?, error? }] } }`
 */
export async function getEscalationFiles(
  input: { id: string },
  auth: LTApiAuth,
): Promise<LTApiResult> {
  try {
    const escalation = await escalationService.getEscalation(input.id);
    if (!escalation) {
      return { status: 404, error: 'Escalation not found' };
    }

    const denied = await assertReadAccess(auth.userId, escalation);
    if (denied) return denied;

    const refs = readFileRefs(escalation.envelope);
    if (refs.length === 0) {
      return { status: 200, data: { files: [] } };
    }

    const files = await signFileRefs(refs, claimSecondsLeft(escalation, auth.userId));
    return { status: 200, data: { files } };
  } catch (err: any) {
    return { status: 500, error: err.message };
  }
}

/**
 * Read one stored file an escalation names, for a caller who may read the
 * escalation. `file` is the ref's `as`; nothing the row does not name is
 * read, and a file over the size cap is refused before it is read.
 *
 * @param input.id: escalation UUID
 * @param input.file: the `as` of one of the row's file refs
 * @returns `{ status: 200, data: { as, name, contentType, size, data } }` with
 *   `data` base64, or 404 when the row or the file is not there, 413 over the cap
 */
export async function readEscalationFile(
  input: { id: string; file: string },
  auth: LTApiAuth,
): Promise<LTApiResult> {
  try {
    const escalation = await escalationService.getEscalation(input.id);
    if (!escalation) return { status: 404, error: 'Escalation not found' };

    const denied = await assertReadAccess(auth.userId, escalation);
    if (denied) return denied;

    const ref = readFileRefs(escalation.envelope)
      .find((r): r is EscalationFileRef => !('error' in r) && r.as === input.file);
    if (!ref) return { status: 404, error: `No file "${input.file}" on this escalation` };

    const key = normalizeFileRefPath(ref.path)!;
    const storage = getStorageBackend();
    const max = config.LT_MCP_ESCALATION_FILE_READ_MAX_BYTES;
    const { size } = await storage.getMetadata(key);
    if (size > max) return { status: 413, error: `File "${ref.as}" is ${size} bytes; the limit is ${max}` };

    const { data } = await storage.read(key);
    if (data.length > max) return { status: 413, error: `File "${ref.as}" is ${data.length} bytes; the limit is ${max}` };
    return {
      status: 200,
      data: {
        as: ref.as,
        name: ref.name ?? path.posix.basename(key),
        contentType: ref.contentType ?? mimeFromPath(key),
        size: data.length,
        data: data.toString('base64'),
      },
    };
  } catch (err: any) {
    return { status: 500, error: err.message };
  }
}
