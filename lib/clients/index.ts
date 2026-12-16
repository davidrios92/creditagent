import factoringCfg from '@/config/clients/factoring-santos/client.json';
import cuCfg from '@/config/clients/us-credit-union/client.json';
import type { ClientConfig, ClientModule } from '../types';
import { creditUnion } from './creditunion';
import { factoring } from './factoring';

/**
 * Client registry. Onboarding a new client = add config/clients/<id>/{client.json, policy.md}
 * and register its deterministic guardrail module here (or reuse an existing one).
 */
export const CLIENTS: Record<string, { config: ClientConfig; module: ClientModule }> = {
  'factoring-santos': { config: factoringCfg as ClientConfig, module: factoring },
  'us-credit-union': { config: cuCfg as ClientConfig, module: creditUnion },
};

export const CLIENT_LIST: ClientConfig[] = Object.values(CLIENTS).map((c) => c.config);
