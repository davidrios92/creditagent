// Client-safe data: client configs and demo cases (no server logic).
import factoringCfg from '@/config/clients/factoring-santos/client.json';
import cuCfg from '@/config/clients/us-credit-union/client.json';
import br1 from '@/data/cases/br-01-metalurgica-litoral.json';
import br2 from '@/data/cases/br-02-embalagens-baixada.json';
import br3 from '@/data/cases/br-03-comercial-praia-grande.json';
import us1 from '@/data/cases/us-01-jordan-ellis.json';
import us2 from '@/data/cases/us-02-priya-raman.json';
import us3 from '@/data/cases/us-03-marcus-webb.json';
import type { CaseFile, ClientConfig } from './types';

export const CONFIGS: ClientConfig[] = [factoringCfg as ClientConfig, cuCfg as ClientConfig];
export const CASES: CaseFile[] = [br1, br2, br3, us1, us2, us3] as CaseFile[];
export const casesFor = (clientId: string) => CASES.filter((c) => c.client === clientId);
export const getCase = (id: string) => CASES.find((c) => c.id === id);
