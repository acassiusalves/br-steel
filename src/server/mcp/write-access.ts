import 'server-only';
import type { Capability } from '@/server/access/types';

/** Oferecer e executar apenas escritas que têm ferramenta publicada no MCP. */
export function mcpWriteEnabled(capability: Capability) {
  return process.env.MCP_WRITES_ENABLED === 'true'
    && capability === 'promocoes:write'
    && process.env.ML_PROMOTIONS_WRITES_ENABLED === 'true';
}
