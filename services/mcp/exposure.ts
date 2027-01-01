/**
 * MCP exposure configuration — controls which tools are visible
 * when long-tail acts as an MCP server for external clients.
 *
 * Set once at startup from startConfig.mcp.exposure.
 * Read by the /mcp endpoint handler on each request.
 */

import { config } from '../../modules/config';

export interface ExposureConfig {
  readOnly?: boolean;
  hideAiWhenUnavailable?: boolean;
  allowServers?: string[];
  denyServers?: string[];
  escalationFileRead?: boolean;
}

/** Returns a row's file bytes over /mcp; listed and callable only when turned on. */
export const ESCALATION_FILE_READ_TOOL = 'read_escalation_file';

let _exposure: ExposureConfig | undefined;

export function setExposureConfig(config?: ExposureConfig): void {
  _exposure = config;
}

export function getExposureConfig(): ExposureConfig | undefined {
  return _exposure;
}

/** Whether read_escalation_file is on: the start config, else LT_MCP_ESCALATION_FILE_READ. */
export function escalationFileReadEnabled(exposure: ExposureConfig | undefined = _exposure): boolean {
  return exposure?.escalationFileRead ?? config.LT_MCP_ESCALATION_FILE_READ;
}
