import Anthropic from '@anthropic-ai/sdk';
import type { ClientConfig, Decision, Doc, ExternalCheck, QaIssue, RuleResult } from './types';
import { parseJson } from './util';

const MODEL = process.env.ANTHROPIC_MODEL || 'claude-sonnet-5-5';
let client: Anthropic | null = null;
export const hasApiKey = () => Boolean(process.env.ANTHROPIC_API_KEY);
const api = () => (client ??= new Anthropic());

type Block = Anthropic.Messages.ContentBlockParam;

async function ask(system: string, content: string | Block[], maxTokens = 2500): Promise<string> {
  const res = await api().messages.create({
    model: MODEL,
    max_tokens: maxTokens,
    system,
    messages: [{ role: 'user', content }],
  });
  return res.content.map((b) => (b.type === 'text' ? b.text : '')).join('');
}

const json = (o: unknown) => JSON.stringify(o, null, 2);

/**
 * Calls the model and parses its JSON answer. If the answer cannot be parsed,
 * logs the raw response (for diagnosis) and retries the call once.
 */
async function askJson<T = any>(agent: string, system: string, content: string | Block[], maxTokens: number): Promise<T> {
  let lastErr: unknown;
  for (let attempt = 1; attempt <= 2; attempt++) {
    const raw = await ask(system, content, maxTokens);
    try {
      return parseJson<T>(raw);
    } catch (e) {
      lastErr = e;
      console.warn(
        `[${agent}] attempt ${attempt}/2: could not parse JSON (${(e as Error).message}). Raw response (first 2000 chars):\n${raw.slice(0, 2000)}`
      );
    }
  }
  throw lastErr;
}

/* ---------------- 1. Intake agent ---------------- */
export async function intakeAgent(cfg: ClientConfig, docs: Doc[]): Promise<Record<string, any>> {
  const system = `You are the document intake agent for ${cfg.name}.
Read every document and extract the fields of the schema below. Rules:
- Use only what is written in the documents. If a field is missing, use null.
- Dates as YYYY-MM-DD. Money and counts as plain numbers (no currency symbols, no thousands separators).
- If two documents disagree, extract each value into its own field as the schema asks; never "fix" a discrepancy.
- Keep duplicated rows exactly as they appear (duplicates are evidence).
Return ONLY a JSON object with exactly these keys:
${json(cfg.extractionSchema)}`;
  const blocks: Block[] = [];
  for (const d of docs) {
    if (d.kind === 'pdf') {
      blocks.push({ type: 'text', text: `--- DOCUMENT: ${d.name} (PDF) ---` });
      blocks.push({ type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: d.content } });
    } else {
      blocks.push({ type: 'text', text: `--- DOCUMENT: ${d.name} ---\n${d.content}` });
    }
  }
  blocks.push({ type: 'text', text: 'Extract the JSON now.' });
  return askJson('intake', system, blocks, 3000);
}

/* ---------------- 4. Policy agent (runs the client skill) ---------------- */
export async function policyAgent(
  cfg: ClientConfig,
  skill: string,
  input: { extracted: unknown; metrics: unknown; external: ExternalCheck[]; analysisDate: string }
): Promise<{ rules: RuleResult[]; decision: Decision; rationale: string }> {
  const system = `${skill}

---
Output format: return ONLY JSON:
{"rules":[{"id":"<rule id>","outcome":"PASS|WARN|REVIEW|DECLINE","value":"<short value>","evidence":"<one sentence with the number>"}],
 "decision":"APPROVE|REVIEW|DECLINE","rationale":"<2-3 sentences>"}
Evaluate every rule, in this order: ${cfg.rules.map((r) => r.id).join(', ')}.`;
  const user = `Analysis date: ${input.analysisDate}

EXTRACTED DATA:
${json(input.extracted)}

COMPUTED METRICS (deterministic, trust these):
${json(input.metrics)}

EXTERNAL CHECKS:
${json(input.external)}`;
  return askJson('policy', system, user, 2500);
}

/* ---------------- 6. Memo writer ---------------- */
export async function memoAgent(
  cfg: ClientConfig,
  input: { extracted: unknown; rules: RuleResult[]; finalDecision: Decision; disagreement: boolean; external: ExternalCheck[] }
): Promise<string> {
  const lang = cfg.language === 'pt' ? 'Brazilian Portuguese' : 'English';
  const system = `You write credit memos for ${cfg.name} (${cfg.product.en}). Write in ${lang}.
Use Markdown with these sections: a one-line header with the decision; "Summary" (2-3 sentences);
"Key findings" (bullets, each citing a number from the evidence); "Conditions / next steps" (bullets);
"Data sources" (one line). Max 220 words. Use only the evidence provided — never add facts.
If a guardrail disagreement is flagged, state clearly that the file goes to human review and why.`;
  const user = `FINAL DECISION: ${input.finalDecision}
GUARDRAIL DISAGREEMENT: ${input.disagreement ? 'YES — agent and deterministic guardrail disagreed; stricter outcome applied' : 'no'}

RULE RESULTS:
${json(input.rules)}

EXTRACTED DATA:
${json(input.extracted)}

EXTERNAL CHECKS:
${json(input.external)}`;
  return (await ask(system, user, 1200)).trim();
}

/* ---------------- 7. QA agent ---------------- */
export async function qaAgent(input: {
  memo: string;
  rules: RuleResult[];
  guardrailRules: RuleResult[];
  extracted: unknown;
  finalDecision: Decision;
}): Promise<{ verdict: 'PASS' | 'NEEDS_HUMAN_ATTENTION'; issues: QaIssue[] }> {
  const system = `You are the QA reviewer. Your job is to catch problems BEFORE a credit memo reaches the client.
Check: (1) every number in the memo matches the evidence; (2) the memo's decision equals the final decision;
(3) no claim in the memo is unsupported by the evidence; (4) any rule where the policy agent and the deterministic
guardrail disagree; (5) anything a careful credit analyst would flag (fraud signals, document inconsistencies).
Be strict but do not invent issues. Return ONLY JSON:
{"verdict":"PASS|NEEDS_HUMAN_ATTENTION","issues":[{"severity":"high|medium|low","description":"..."}]}`;
  const user = `FINAL DECISION: ${input.finalDecision}

MEMO:
${input.memo}

POLICY AGENT RULES:
${json(input.rules)}

DETERMINISTIC GUARDRAIL RULES:
${json(input.guardrailRules)}

EXTRACTED DATA:
${json(input.extracted)}`;
  return askJson('qa', system, user, 1500);
}

/* ---------------- Mock mode (no API key): deterministic stand-ins ---------------- */
export function mockMemo(cfg: ClientConfig, rules: RuleResult[], decision: Decision): string {
  const pt = cfg.language === 'pt';
  const label = (id: string) => cfg.rules.find((r) => r.id === id)?.label ?? id;
  const flagged = rules.filter((r) => r.outcome !== 'PASS');
  const lines = (flagged.length ? flagged : rules.slice(0, 3)).map((r) => `- **${label(r.id)}** — ${r.outcome}: ${r.evidence}`);
  return pt
    ? `### Decisão: ${decision}\n\n**Resumo**\nMemo gerado em modo demonstração (sem chave de API), a partir do guardrail determinístico.\n\n**Principais achados**\n${lines.join('\n')}\n\n**Próximos passos**\n- ${decision === 'APPROVE' ? 'Seguir para formalização.' : 'Encaminhar ao comitê de crédito.'}\n\n**Fontes**: documentos do cedente (simulados) + Receita Federal via BrasilAPI.`
    : `### Decision: ${decision}\n\n**Summary**\nMemo generated in demo mode (no API key) from the deterministic guardrail.\n\n**Key findings**\n${lines.join('\n')}\n\n**Next steps**\n- ${decision === 'APPROVE' ? 'Proceed to closing.' : 'Route to an underwriter.'}\n\n**Data sources**: application, paystub, credit report, purchase agreement (simulated).`;
}
