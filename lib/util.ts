import type { Decision, Outcome, RuleResult } from './types';

export const days = (from: string, to: string) =>
  Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);

export const round = (n: number, d = 1) => Math.round(n * 10 ** d) / 10 ** d;

export const onlyDigits = (s: unknown) => String(s ?? '').replace(/\D/g, '');

/** Valid CNPJ check digits. Demo cedentes use invalid ones on purpose (e.g. 11.111.111/0001-11). */
export function isValidCnpj(raw: unknown): boolean {
  const c = onlyDigits(raw);
  if (c.length !== 14 || /^(\d)\1+$/.test(c)) return false;
  const calc = (base: string) => {
    const w = base.length === 12 ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
    const s = base.split('').reduce((acc, d, i) => acc + Number(d) * w[i], 0);
    const r = s % 11;
    return r < 2 ? 0 : 11 - r;
  };
  const d1 = calc(c.slice(0, 12));
  const d2 = calc(c.slice(0, 12) + d1);
  return c.endsWith(`${d1}${d2}`);
}

export const brl = (n: number) =>
  'R$ ' + Number(n || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const usd = (n: number) =>
  '$' + Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const severity: Record<Outcome, number> = { PASS: 0, WARN: 0, REVIEW: 1, DECLINE: 2 };

export function aggregate(rules: RuleResult[]): Decision {
  const worst = Math.max(0, ...rules.map((r) => severity[r.outcome] ?? 1));
  return worst === 2 ? 'DECLINE' : worst === 1 ? 'REVIEW' : 'APPROVE';
}

const dSeverity: Record<Decision, number> = { APPROVE: 0, REVIEW: 1, DECLINE: 2 };
export const stricter = (a: Decision, b: Decision): Decision => (dSeverity[a] >= dSeverity[b] ? a : b);

export function band(value: number, passMax: number, reviewMax: number | null): Outcome {
  if (value <= passMax) return 'PASS';
  if (reviewMax === null || value <= reviewMax) return 'REVIEW';
  return 'DECLINE';
}

/** Pulls the first JSON object out of a model response. */
export function parseJson<T = any>(text: string): T {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  const body = fenced ? fenced[1] : text;
  const start = body.indexOf('{');
  const end = body.lastIndexOf('}');
  if (start === -1 || end === -1) throw new Error('Model did not return JSON');
  return JSON.parse(body.slice(start, end + 1));
}

/** Field-level comparison of extracted data vs. ground truth, for evals. */
export function compareFields(expected: any, got: any, prefix = ''): { path: string; expected: unknown; got: unknown; ok: boolean }[] {
  const out: { path: string; expected: unknown; got: unknown; ok: boolean }[] = [];
  if (Array.isArray(expected)) {
    expected.forEach((e, i) => out.push(...compareFields(e, Array.isArray(got) ? got[i] : undefined, `${prefix}[${i}]`)));
    return out;
  }
  if (expected && typeof expected === 'object') {
    for (const k of Object.keys(expected)) out.push(...compareFields(expected[k], got?.[k], prefix ? `${prefix}.${k}` : k));
    return out;
  }
  out.push({ path: prefix, expected, got, ok: sameValue(expected, got) });
  return out;
}

function sameValue(a: unknown, b: unknown): boolean {
  if (a === null || a === undefined) return b === null || b === undefined || b === '' || b === 'null';
  if (typeof a === 'number') {
    const n = typeof b === 'number' ? b : Number(String(b).replace(/[^\d.-]/g, ''));
    return Number.isFinite(n) && Math.abs(n - a) <= Math.max(0.01, Math.abs(a) * 0.005);
  }
  if (typeof a === 'boolean') return a === b || String(a) === String(b);
  const norm = (s: unknown) => String(s ?? '').toLowerCase().normalize('NFD').replace(/[^a-z0-9]/g, '');
  return norm(a) === norm(b);
}
