'use client';

import { useEffect, useMemo, useRef, useState, type JSX } from 'react';
import { CONFIGS, casesFor } from '@/lib/catalog';
import { STRINGS } from '@/lib/i18n';
import type { CaseFile, Decision, Doc, FinalResult, Lang, Outcome, PipelineEvent, StepId } from '@/lib/types';

const STEPS: StepId[] = ['intake', 'external', 'metrics', 'policy', 'guardrail', 'memo', 'qa'];
type StepState = { status: 'idle' | 'running' | 'done' | 'skipped' | 'error'; data?: unknown; ms?: number; note?: string };
const emptySteps = (): Record<StepId, StepState> =>
  Object.fromEntries(STEPS.map((s) => [s, { status: 'idle' }])) as Record<StepId, StepState>;

async function streamRun(body: object, onEvent: (e: PipelineEvent) => void): Promise<FinalResult | null> {
  const res = await fetch('/api/analyze', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  if (!res.body) throw new Error(`HTTP ${res.status}`);
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  let final: FinalResult | null = null;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let i: number;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (!line) continue;
      const ev = JSON.parse(line) as PipelineEvent;
      if (ev.type === 'final') final = ev.result;
      onEvent(ev);
    }
  }
  return final;
}

/* ---------- tiny markdown renderer (headers, bold, bullets) ---------- */
function Md({ text }: { text: string }) {
  const inline = (s: string) =>
    s.split(/(\*\*[^*]+\*\*)/g).map((p, i) => (p.startsWith('**') ? <strong key={i}>{p.slice(2, -2)}</strong> : <span key={i}>{p}</span>));
  const blocks: JSX.Element[] = [];
  let list: string[] = [];
  const flush = () => {
    if (list.length) blocks.push(<ul key={blocks.length}>{list.map((l, i) => <li key={i}>{inline(l)}</li>)}</ul>);
    list = [];
  };
  text.split('\n').forEach((raw) => {
    const l = raw.trim();
    if (/^[-*] /.test(l)) return list.push(l.slice(2));
    flush();
    if (!l) return;
    const h = l.match(/^(#{1,4})\s+(.*)/);
    if (h) blocks.push(<h4 key={blocks.length}>{inline(h[2])}</h4>);
    else blocks.push(<p key={blocks.length}>{inline(l)}</p>);
  });
  flush();
  return <div className="md">{blocks}</div>;
}

const Pill = ({ v }: { v: Decision | Outcome | string }) => <span className={`pill pill-${String(v).toLowerCase()}`}>{v}</span>;

function Json({ data }: { data: unknown }) {
  return <pre className="json">{JSON.stringify(data, null, 2)}</pre>;
}

export default function Home() {
  const [lang, setLang] = useState<Lang>('en');
  const t = STRINGS[lang];
  const [clientId, setClientId] = useState(CONFIGS[0].id);
  const cfg = CONFIGS.find((c) => c.id === clientId)!;
  const cases = useMemo(() => casesFor(clientId), [clientId]);
  const [tab, setTab] = useState<'analysis' | 'delivery' | 'arch'>('analysis');
  const [caseId, setCaseId] = useState<string>(cases[0].id);
  const [health, setHealth] = useState<{ mock: boolean; model: string } | null>(null);

  useEffect(() => {
    fetch('/api/analyze').then((r) => r.json()).then(setHealth).catch(() => setHealth(null));
  }, []);
  useEffect(() => {
    setCaseId(casesFor(clientId)[0].id);
    resetRun();
    setSuite({});
  }, [clientId]);

  /* ---------- single run ---------- */
  const [steps, setSteps] = useState(emptySteps);
  const [open, setOpen] = useState<StepId | null>(null);
  const [result, setResult] = useState<FinalResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [signoff, setSignoff] = useState<'signed' | 'overridden' | null>(null);
  const [liveCnpj, setLiveCnpj] = useState('');
  const [customText, setCustomText] = useState('');
  const [customFiles, setCustomFiles] = useState<Doc[]>([]);
  const fileRef = useRef<HTMLInputElement>(null);

  function resetRun() {
    setSteps(emptySteps());
    setResult(null);
    setError(null);
    setSignoff(null);
    setOpen(null);
  }

  const selectedCase: CaseFile | undefined = cases.find((c) => c.id === caseId);
  const isCustom = caseId === 'custom';

  async function onFiles(list: FileList | null) {
    if (!list) return;
    const docs: Doc[] = [];
    for (const f of Array.from(list)) {
      if (f.type === 'application/pdf' || f.name.toLowerCase().endsWith('.pdf')) {
        const buf = new Uint8Array(await f.arrayBuffer());
        let bin = '';
        buf.forEach((b) => (bin += String.fromCharCode(b)));
        docs.push({ name: f.name, kind: 'pdf', content: btoa(bin) });
      } else docs.push({ name: f.name, kind: 'text', content: await f.text() });
    }
    setCustomFiles((d) => [...d, ...docs]);
  }

  async function run() {
    resetRun();
    setBusy(true);
    const documents: Doc[] | undefined = isCustom
      ? [...customFiles, ...(customText.trim() ? [{ name: 'pasted.txt', kind: 'text' as const, content: customText }] : [])]
      : undefined;
    try {
      await streamRun({ clientId, caseId: isCustom ? undefined : caseId, documents, liveCnpj }, (ev) => {
        if (ev.type === 'step') setSteps((s) => ({ ...s, [ev.step]: { status: ev.status, data: ev.data, ms: ev.ms, note: ev.note } }));
        if (ev.type === 'final') setResult(ev.result);
        if (ev.type === 'error') setError(ev.message);
      });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  /* ---------- test suite ---------- */
  const [suite, setSuite] = useState<Record<string, { status: 'running' | 'done' | 'error'; result?: FinalResult; error?: string }>>({});
  const [suiteBusy, setSuiteBusy] = useState(false);
  async function runSuite() {
    setSuiteBusy(true);
    setSuite({});
    await Promise.all(
      cases.map(async (c) => {
        setSuite((s) => ({ ...s, [c.id]: { status: 'running' } }));
        try {
          let err: string | undefined;
          const r = await streamRun({ clientId, caseId: c.id }, (ev) => {
            if (ev.type === 'error') err = ev.message;
          });
          setSuite((s) => ({ ...s, [c.id]: r ? { status: 'done', result: r } : { status: 'error', error: err ?? 'no result' } }));
        } catch (e) {
          setSuite((s) => ({ ...s, [c.id]: { status: 'error', error: (e as Error).message } }));
        }
      })
    );
    setSuiteBusy(false);
  }
  const done = Object.values(suite).filter((s) => s.result).map((s) => s.result!);
  const correct = done.filter((r) => r.eval?.decisionMatch).length;
  const avgAcc = done.length ? Math.round((done.reduce((a, r) => a + (r.eval?.fieldAccuracy ?? 0), 0) / done.length) * 10) / 10 : null;
  const disagreements = done.filter((r) => r.disagreement).length;
  const suiteComplete = done.length === cases.length;
  const autoChecks = [suiteComplete && correct === cases.length, suiteComplete && (avgAcc ?? 0) >= 95, suiteComplete && disagreements === 0];
  const [manualChecks, setManualChecks] = useState<Record<string, boolean>>({});

  return (
    <div className="app">
      <header className="top">
        <div className="brand">
          <span className="mark">◆</span>
          <div>
            <h1>Credit Agent Desk</h1>
            <p>{t.tagline}</p>
          </div>
        </div>
        <div className="top-right">
          {health && <span className={`mode ${health.mock ? 'mode-mock' : 'mode-live'}`}>{health.mock ? t.mock : `${t.live} · ${health.model}`}</span>}
          <div className="seg">
            {(['en', 'pt'] as Lang[]).map((l) => (
              <button key={l} className={lang === l ? 'on' : ''} onClick={() => setLang(l)}>{l.toUpperCase()}</button>
            ))}
          </div>
        </div>
      </header>

      <section className="clients">
        {CONFIGS.map((c) => (
          <button key={c.id} className={`client ${c.id === clientId ? 'on' : ''}`} onClick={() => setClientId(c.id)}>
            <span className="flag">{c.country}</span>
            <span>
              <strong>{c.name}</strong>
              <small>{c.product[lang]}</small>
            </span>
          </button>
        ))}
      </section>

      <nav className="tabs">
        {([['analysis', t.tabAnalysis], ['delivery', t.tabDelivery], ['arch', t.tabArch]] as const).map(([k, label]) => (
          <button key={k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{label}</button>
        ))}
      </nav>

      {tab === 'analysis' && (
        <main className="grid">
          <aside className="side">
            <h3>{t.cases}</h3>
            {cases.map((c) => (
              <button key={c.id} className={`case ${caseId === c.id ? 'on' : ''}`} onClick={() => { setCaseId(c.id); resetRun(); }}>
                <strong>{c.title[lang]}</strong>
                <small>{c.summary[lang]}</small>
              </button>
            ))}
            <button className={`case ${isCustom ? 'on' : ''}`} onClick={() => { setCaseId('custom'); resetRun(); }}>
              <strong>+ {t.custom}</strong>
              <small>{t.customHint}</small>
            </button>

            {cfg.country === 'BR' && (
              <div className="field">
                <label>{t.liveCnpj}</label>
                <input value={liveCnpj} onChange={(e) => setLiveCnpj(e.target.value)} placeholder="00.000.000/0001-00" />
                <small>{t.liveCnpjHint}</small>
              </div>
            )}

            <h3>{t.documents}</h3>
            {isCustom ? (
              <div className="custom">
                <textarea value={customText} onChange={(e) => setCustomText(e.target.value)} placeholder={t.paste} rows={8} />
                <input ref={fileRef} type="file" multiple accept=".txt,.md,.pdf,text/plain,application/pdf" hidden onChange={(e) => onFiles(e.target.files)} />
                <button className="ghost" onClick={() => fileRef.current?.click()}>{t.upload}</button>
                {customFiles.map((d, i) => (
                  <div key={i} className="doc-chip">{d.name} <button onClick={() => setCustomFiles((f) => f.filter((_, j) => j !== i))}>×</button></div>
                ))}
              </div>
            ) : (
              selectedCase?.documents.map((d) => (
                <details key={d.name} className="doc">
                  <summary>{d.name} {d.simulated && <span className="sim">{t.simulated}</span>}</summary>
                  <pre>{d.content}</pre>
                </details>
              ))
            )}
          </aside>

          <section className="main">
            <div className="run-bar">
              <div>
                <h2>{isCustom ? t.custom : selectedCase?.title[lang]}</h2>
                <p className="muted">{cfg.description[lang]}</p>
              </div>
              <button className="primary" disabled={busy} onClick={run}>{busy ? t.running : t.run}</button>
            </div>

            <h3>{t.pipeline}</h3>
            <ol className="steps">
              {STEPS.map((s, i) => {
                const st = steps[s];
                const [label, desc] = t.steps[s];
                return (
                  <li key={s} className={`step st-${st.status}`}>
                    <button className="step-head" onClick={() => setOpen(open === s ? null : s)} disabled={!st.data}>
                      <span className="dot">{st.status === 'done' ? '✓' : st.status === 'error' ? '!' : i + 1}</span>
                      <span className="step-text">
                        <strong>{label}</strong>
                        <small>{st.note ?? desc}</small>
                      </span>
                      {st.ms !== undefined && <span className="ms">{(st.ms / 1000).toFixed(1)}s</span>}
                    </button>
                    {open === s && st.data !== undefined && <Json data={st.data} />}
                  </li>
                );
              })}
              <li className={`step ${result ? (signoff ? 'st-done' : 'st-running') : 'st-idle'}`}>
                <div className="step-head static">
                  <span className="dot">{signoff ? '✓' : 8}</span>
                  <span className="step-text"><strong>{t.human}</strong><small>{t.humanHint}</small></span>
                </div>
              </li>
            </ol>

            {error && <div className="banner banner-error">{error}</div>}

            {result && (
              <div className="results">
                <div className="decision-row">
                  <div className={`decision d-${result.finalDecision.toLowerCase()}`}>
                    <small>{t.decision}</small>
                    <strong>{result.finalDecision}</strong>
                    <span>{(result.totalMs / 1000).toFixed(1)}s</span>
                  </div>
                  <div className="decision-meta">
                    <div>{t.agent}: <Pill v={result.agentDecision} /></div>
                    <div>{t.guardrail}: <Pill v={result.guardrailDecision} /></div>
                    <div className={`banner ${result.disagreement ? 'banner-warn' : 'banner-ok'}`}>{result.disagreement ? t.disagreement : t.agree}</div>
                  </div>
                </div>

                <table className="rules">
                  <thead><tr><th>{t.rule}</th><th>{t.agent}</th><th>{t.guardrail}</th><th>{t.evidence}</th></tr></thead>
                  <tbody>
                    {result.guardrailRules.map((g) => {
                      const a = result.rules.find((r) => r.id === g.id);
                      const diff = !a || (a.outcome === 'DECLINE') !== (g.outcome === 'DECLINE') || (a.outcome === 'REVIEW') !== (g.outcome === 'REVIEW');
                      return (
                        <tr key={g.id} className={diff ? 'diff' : ''}>
                          <td>{g.label ?? g.id}</td>
                          <td>{a ? <Pill v={a.outcome} /> : '—'}</td>
                          <td><Pill v={g.outcome} /></td>
                          <td className="ev">{a?.evidence ?? g.evidence}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>

                <div className="two">
                  <div className="card">
                    <h3>{t.memo}</h3>
                    <Md text={result.memo} />
                  </div>
                  <div className="card">
                    <h3>{t.qa} <Pill v={result.qa.verdict === 'PASS' ? 'PASS' : 'REVIEW'} /></h3>
                    {result.qa.issues.length === 0 ? <p className="muted">{t.noIssues}</p> : (
                      <ul className="issues">
                        {result.qa.issues.map((i, k) => <li key={k} className={`sev-${i.severity}`}><span>{i.severity}</span>{i.description}</li>)}
                      </ul>
                    )}
                    <h3 style={{ marginTop: 20 }}>{t.human}</h3>
                    {signoff ? (
                      <div className={`banner ${signoff === 'signed' ? 'banner-ok' : 'banner-warn'}`}>{signoff === 'signed' ? t.signed : t.overridden}</div>
                    ) : (
                      <div className="btns">
                        <button className="primary" onClick={() => setSignoff('signed')}>{t.approveBtn}</button>
                        <button className="ghost" onClick={() => setSignoff('overridden')}>{t.overrideBtn}</button>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            )}
          </section>
        </main>
      )}

      {tab === 'delivery' && (
        <main className="delivery">
          <div className="card">
            <h3>{t.kickoff} — {cfg.name}</h3>
            <ul className="plain">{cfg.kickoff.map((k, i) => <li key={i}>{k}</li>)}</ul>
          </div>

          <div className="card">
            <div className="run-bar">
              <h3>{t.suite}</h3>
              <button className="primary" disabled={suiteBusy} onClick={runSuite}>{suiteBusy ? t.running : t.runSuite}</button>
            </div>
            <div className="kpis">
              <div><small>{t.decisionsCorrect}</small><strong>{done.length ? `${correct}/${done.length}` : '—'}</strong></div>
              <div><small>{t.avgAccuracy}</small><strong>{avgAcc !== null ? `${avgAcc}%` : '—'}</strong></div>
              <div><small>{t.disagreements}</small><strong>{done.length ? disagreements : '—'}</strong></div>
            </div>
            <table className="rules">
              <thead><tr><th>Case</th><th>{t.expected}</th><th>{t.got}</th><th>{t.match}</th><th>{t.fieldAcc}</th><th>{t.issues}</th><th>{t.time}</th></tr></thead>
              <tbody>
                {cases.map((c) => {
                  const s = suite[c.id];
                  const r = s?.result;
                  return (
                    <tr key={c.id}>
                      <td>{c.title[lang]}</td>
                      <td><Pill v={c.expected} /></td>
                      <td>{s?.status === 'running' ? '…' : s?.status === 'error' ? <span className="err">{s.error}</span> : r ? <Pill v={r.finalDecision} /> : '—'}</td>
                      <td>{r ? (r.eval?.decisionMatch ? '✅' : '❌') : ''}</td>
                      <td>{r?.eval ? `${r.eval.fieldAccuracy}% (${r.eval.fieldsChecked})` : ''}</td>
                      <td>{r ? r.qa.issues.length : ''}</td>
                      <td>{r ? `${(r.totalMs / 1000).toFixed(1)}s` : ''}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {done.some((r) => r.eval?.mismatches.length) && (
              <details className="doc">
                <summary>{t.mismatches}</summary>
                <Json data={done.filter((r) => r.eval?.mismatches.length).map((r) => ({ case: r.caseId, mismatches: r.eval!.mismatches }))} />
              </details>
            )}
          </div>

          <div className="card">
            <h3>{t.goLive}</h3>
            <ul className="checks">
              {cfg.goLive.map((g, i) => {
                const auto = i < 3;
                const checked = auto ? autoChecks[i] : Boolean(manualChecks[`${clientId}-${i}`]);
                return (
                  <li key={i}>
                    <label>
                      <input type="checkbox" checked={checked} disabled={auto} onChange={(e) => setManualChecks((m) => ({ ...m, [`${clientId}-${i}`]: e.target.checked }))} />
                      {g} {auto && <span className="auto">auto</span>}
                    </label>
                  </li>
                );
              })}
            </ul>
          </div>
        </main>
      )}

      {tab === 'arch' && (
        <main className="arch">
          <div className="card">
            <h3>{lang === 'pt' ? 'Fluxo' : 'Flow'}</h3>
            <div className="flow">
              {['Documents', ...STEPS.map((s) => t.steps[s][0]), t.human, lang === 'pt' ? 'Cliente' : 'Client'].map((s, i, a) => (
                <span key={i} className="flow-item">
                  <span className={`box ${/code|código/i.test(s) ? 'box-code' : ''}`}>{s}</span>
                  {i < a.length - 1 && <span className="arrow">→</span>}
                </span>
              ))}
            </div>
            <p className="muted">
              {lang === 'pt'
                ? 'Caixas escuras = código determinístico. O modelo raciocina; o código verifica. Quando discordam, vence o resultado mais restritivo e uma pessoa decide.'
                : 'Dark boxes = deterministic code. The model reasons; code verifies. When they disagree, the stricter outcome wins and a person decides.'}
            </p>
          </div>
          <div className="two">
            <div className="card">
              <h3>{lang === 'pt' ? 'Onboarding de um novo cliente' : 'Onboarding a new client'}</h3>
              <ol className="plain">
                {(lang === 'pt'
                  ? ['Kickoff: objetivo, escopo, critério de sucesso', 'Converter a política de crédito em uma skill (policy.md)', 'Configurar o schema de extração (client.json)', 'Montar casos de referência com a decisão esperada', 'Rodar a suite até 100% e acurácia ≥ 95%', 'Go-live com revisão humana + monitoramento']
                  : ['Kickoff: goal, scope, success criteria', 'Turn the credit policy into a skill (policy.md)', 'Configure the extraction schema (client.json)', 'Build golden cases with the expected decision', 'Run the suite until 100% and ≥ 95% accuracy', 'Go live with human review + monitoring']
                ).map((x, i) => <li key={i}>{x}</li>)}
              </ol>
            </div>
            <div className="card">
              <h3>Stack</h3>
              <ul className="plain">
                <li>Claude (Anthropic API) — intake, policy, memo and QA agents</li>
                <li>Skills — one <code>policy.md</code> per client</li>
                <li>BrasilAPI / ReceitaWS — live Receita Federal CNPJ data</li>
                <li>TypeScript guardrails — metrics and rules recomputed in code</li>
                <li>Next.js on Vercel — streaming pipeline UI</li>
                <li>Built with Claude Code</li>
              </ul>
            </div>
          </div>
        </main>
      )}

      <footer className="foot">
        {lang === 'pt'
          ? 'Demo: empresas e pessoas dos documentos são fictícias; dados da Receita Federal são consultados ao vivo. Construído por Emanuel Rios.'
          : 'Demo: companies and people in the documents are fictional; Receita Federal data is looked up live. Built by Emanuel Rios.'}
      </footer>
    </div>
  );
}
