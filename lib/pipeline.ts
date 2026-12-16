import { hasApiKey, intakeAgent, memoAgent, mockMemo, policyAgent, qaAgent } from './agents';
import { CLIENTS } from './clients';
import { SKILLS } from './generated/skills';
import type { CaseFile, Doc, FinalResult, Outcome, PipelineEvent, QaIssue, RuleResult, StepId } from './types';
import { aggregate, compareFields, stricter } from './util';

export interface RunInput {
  clientId: string;
  caseFile?: CaseFile;
  documents?: Doc[];
  liveCnpj?: string;
  analysisDate?: string;
}

const sev = (o: Outcome) => (o === 'DECLINE' ? 2 : o === 'REVIEW' ? 1 : 0);

export async function runPipeline(input: RunInput, emit: (e: PipelineEvent) => void): Promise<void> {
  const t0 = Date.now();
  const entry = CLIENTS[input.clientId];
  if (!entry) throw new Error(`Unknown client: ${input.clientId}`);
  const { config: cfg, module: mod } = entry;
  const skill = SKILLS[input.clientId] ?? '';
  const docs = input.documents?.length ? input.documents : input.caseFile?.documents ?? [];
  const analysisDate = input.caseFile?.analysisDate ?? input.analysisDate ?? new Date().toISOString().slice(0, 10);
  const mock = !hasApiKey();
  if (mock && !input.caseFile) throw new Error('Custom documents need ANTHROPIC_API_KEY (mock mode only runs the demo cases).');

  const step = async <T>(id: StepId, fn: () => Promise<T> | T, note?: (r: T) => string | undefined): Promise<T> => {
    emit({ type: 'step', step: id, status: 'running' });
    const s = Date.now();
    try {
      const data = await fn();
      emit({ type: 'step', step: id, status: 'done', data, ms: Date.now() - s, note: note?.(data) });
      return data;
    } catch (e) {
      emit({ type: 'step', step: id, status: 'error', note: (e as Error).message, ms: Date.now() - s });
      throw e;
    }
  };

  // 1. Intake agent: documents -> structured fields
  const extracted = await step('intake', async () =>
    mock ? structuredClone(input.caseFile!.groundTruth) as Record<string, any> : intakeAgent(cfg, docs)
  , () => (mock ? 'mock: ground truth used' : undefined));

  // 2. External checks (live Receita Federal lookups for Brazil)
  const external = await step('external', () => mod.externalChecks(extracted, { liveCnpj: input.liveCnpj }));

  // 3. Deterministic metrics (code, not AI)
  const metrics = await step('metrics', () => mod.computeMetrics(extracted, analysisDate));

  // 4. Policy agent applies the client's skill
  const guardrailRules = mod.evaluateRules(extracted, metrics, external, analysisDate);
  const policy = await step('policy', async () =>
    mock
      ? { rules: guardrailRules, decision: aggregate(guardrailRules), rationale: 'mock: deterministic rules used' }
      : policyAgent(cfg, skill, { extracted, metrics, external, analysisDate })
  );
  const labels = Object.fromEntries(cfg.rules.map((r) => [r.id, r.label]));
  const rules: RuleResult[] = policy.rules.map((r) => ({ ...r, label: labels[r.id] ?? r.id }));

  // 5. Guardrail: recompute every rule in code and compare with the agent
  const guard = await step('guardrail', () => {
    const gDecision = aggregate(guardrailRules);
    const diffs = guardrailRules
      .map((g) => {
        const a = rules.find((r) => r.id === g.id);
        return { id: g.id, label: labels[g.id], agent: a?.outcome ?? 'MISSING', guardrail: g.outcome, guardrailEvidence: g.evidence };
      })
      .filter((d) => d.agent === 'MISSING' || sev(d.agent as Outcome) !== sev(d.guardrail));
    const agentDecision = policy.decision;
    const aggregateMismatch = aggregate(rules) !== agentDecision;
    return {
      agentDecision,
      guardrailDecision: gDecision,
      finalDecision: stricter(agentDecision, gDecision),
      disagreement: diffs.length > 0 || agentDecision !== gDecision || aggregateMismatch,
      aggregateMismatch,
      diffs,
      rules: guardrailRules.map((g) => ({ ...g, label: labels[g.id] })),
    };
  }, (g) => (g.disagreement ? `${g.diffs.length} rule disagreement(s) → stricter outcome applied` : 'agent and guardrail agree'));

  // 6. Memo writer
  const memo = await step('memo', async () =>
    mock
      ? mockMemo(cfg, guardrailRules, guard.finalDecision)
      : memoAgent(cfg, { extracted, rules, finalDecision: guard.finalDecision, disagreement: guard.disagreement, external })
  );

  // 7. QA agent reviews the memo against the evidence
  const qa = await step('qa', async () => {
    const deterministic: QaIssue[] = guard.diffs.map((d) => ({
      severity: 'high' as const,
      description: `Guardrail disagreement on ${d.label}: agent=${d.agent}, guardrail=${d.guardrail}. ${d.guardrailEvidence}`,
    }));
    if (mock) {
      const flagged = guardrailRules.filter((r) => r.outcome === 'DECLINE' || r.outcome === 'REVIEW');
      const issues: QaIssue[] = [...deterministic, ...flagged.map((r) => ({ severity: (r.outcome === 'DECLINE' ? 'high' : 'medium') as QaIssue['severity'], description: `${labels[r.id]}: ${r.evidence}` }))];
      return { verdict: issues.length ? 'NEEDS_HUMAN_ATTENTION' as const : 'PASS' as const, issues };
    }
    const r = await qaAgent({ memo, rules, guardrailRules, extracted, finalDecision: guard.finalDecision });
    const issues = [...deterministic, ...(r.issues ?? [])];
    return { verdict: issues.some((i) => i.severity === 'high') ? 'NEEDS_HUMAN_ATTENTION' as const : r.verdict, issues };
  });

  // Evals: only when the case has ground truth
  let evalResult: FinalResult['eval'];
  if (input.caseFile && !input.documents?.length) {
    const cmp = compareFields(input.caseFile.groundTruth, extracted);
    const ok = cmp.filter((c) => c.ok).length;
    evalResult = {
      expected: input.caseFile.expected,
      decisionMatch: guard.finalDecision === input.caseFile.expected,
      fieldAccuracy: cmp.length ? Math.round((ok / cmp.length) * 1000) / 10 : 0,
      fieldsChecked: cmp.length,
      mismatches: cmp.filter((c) => !c.ok).map(({ path, expected, got }) => ({ path, expected, got })),
    };
  }

  emit({
    type: 'final',
    result: {
      caseId: input.caseFile?.id,
      clientId: input.clientId,
      mock,
      agentDecision: guard.agentDecision,
      guardrailDecision: guard.guardrailDecision,
      finalDecision: guard.finalDecision,
      disagreement: guard.disagreement,
      rules,
      guardrailRules: guard.rules,
      memo,
      qa,
      eval: evalResult,
      totalMs: Date.now() - t0,
    },
  });
}
