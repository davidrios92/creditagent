export type Outcome = 'PASS' | 'WARN' | 'REVIEW' | 'DECLINE';
export type Decision = 'APPROVE' | 'REVIEW' | 'DECLINE';
export type Lang = 'en' | 'pt';
export type I18n = { en: string; pt: string };

export interface Doc {
  name: string;
  kind: 'text' | 'pdf';
  /** Plain text, or base64 for PDFs */
  content: string;
  simulated?: boolean;
}

export interface CaseFile {
  id: string;
  client: string;
  title: I18n;
  summary: I18n;
  expected: Decision;
  analysisDate: string; // YYYY-MM-DD, fixed so results are reproducible
  documents: Doc[];
  /** What a careful human analyst would extract. Used for evals and mock mode. */
  groundTruth: Record<string, unknown>;
}

export interface RuleDef {
  id: string;
  label: string;
}

export interface ClientConfig {
  id: string;
  name: string;
  country: string;
  language: Lang;
  product: I18n;
  description: I18n;
  kickoff: string[];
  goLive: string[];
  rules: RuleDef[];
  extractionSchema: Record<string, string>;
}

export interface RuleResult {
  id: string;
  label?: string;
  outcome: Outcome;
  value?: string;
  evidence: string;
}

export interface ExternalCheck {
  cnpj?: string;
  role: string;
  source: 'BrasilAPI' | 'ReceitaWS' | 'simulated' | 'unavailable' | 'document';
  name?: string;
  status?: string;
  openedAt?: string;
  activity?: string;
  city?: string;
  note?: string;
}

export type StepId = 'intake' | 'external' | 'metrics' | 'policy' | 'guardrail' | 'memo' | 'qa';

export interface QaIssue {
  severity: 'high' | 'medium' | 'low';
  description: string;
}

export interface FinalResult {
  caseId?: string;
  clientId: string;
  mock: boolean;
  agentDecision: Decision;
  guardrailDecision: Decision;
  finalDecision: Decision;
  disagreement: boolean;
  rules: RuleResult[];
  guardrailRules: RuleResult[];
  memo: string;
  qa: { verdict: 'PASS' | 'NEEDS_HUMAN_ATTENTION'; issues: QaIssue[] };
  eval?: {
    expected: Decision;
    decisionMatch: boolean;
    fieldAccuracy: number;
    fieldsChecked: number;
    mismatches: { path: string; expected: unknown; got: unknown }[];
  };
  totalMs: number;
}

export type PipelineEvent =
  | { type: 'step'; step: StepId; status: 'running' | 'done' | 'skipped' | 'error'; data?: unknown; ms?: number; note?: string }
  | { type: 'final'; result: FinalResult }
  | { type: 'error'; message: string };

export interface ClientModule {
  computeMetrics(extracted: Record<string, any>, analysisDate: string): Record<string, number | string | boolean | string[]>;
  externalChecks(extracted: Record<string, any>, opts: { liveCnpj?: string }): Promise<ExternalCheck[]>;
  evaluateRules(
    extracted: Record<string, any>,
    metrics: Record<string, any>,
    external: ExternalCheck[],
    analysisDate: string
  ): RuleResult[];
}
