import type { ExternalCheck } from './types';
import { isValidCnpj, onlyDigits } from './util';

async function fetchJson(url: string, ms: number) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), ms);
  try {
    const r = await fetch(url, { signal: ctrl.signal, headers: { Accept: 'application/json' }, cache: 'no-store' });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return await r.json();
  } finally {
    clearTimeout(t);
  }
}

/**
 * Live lookup at Receita Federal data through BrasilAPI, falling back to ReceitaWS.
 * Simulated (invalid) CNPJs are never sent anywhere.
 */
export async function lookupCnpj(raw: string, role: string): Promise<ExternalCheck> {
  const cnpj = onlyDigits(raw);
  if (!isValidCnpj(cnpj)) {
    return { cnpj: raw, role, source: 'simulated', note: 'CNPJ simulado (dígitos inválidos de propósito) — não consultado' };
  }
  try {
    const d = await fetchJson(`https://brasilapi.com.br/api/cnpj/v1/${cnpj}`, 7000);
    return {
      cnpj: raw,
      role,
      source: 'BrasilAPI',
      name: d.razao_social,
      status: String(d.descricao_situacao_cadastral ?? '').toUpperCase(),
      openedAt: d.data_inicio_atividade,
      activity: d.cnae_fiscal_descricao,
      city: [d.municipio, d.uf].filter(Boolean).join('/'),
    };
  } catch {
    try {
      const d = await fetchJson(`https://receitaws.com.br/v1/cnpj/${cnpj}`, 7000);
      if (d.status === 'ERROR') throw new Error(d.message);
      const [dd, mm, yyyy] = String(d.abertura ?? '').split('/');
      return {
        cnpj: raw,
        role,
        source: 'ReceitaWS',
        name: d.nome,
        status: String(d.situacao ?? '').toUpperCase(),
        openedAt: yyyy ? `${yyyy}-${mm}-${dd}` : undefined,
        activity: d.atividade_principal?.[0]?.text,
        city: [d.municipio, d.uf].filter(Boolean).join('/'),
      };
    } catch (e) {
      return { cnpj: raw, role, source: 'unavailable', note: `Consulta indisponível: ${(e as Error).message}` };
    }
  }
}
