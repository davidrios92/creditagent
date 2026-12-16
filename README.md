# Credit Agent Desk

**AI agents that analyze credit files, plus a delivery layer that shows whether they got it right.**

One agent pipeline, two clients, two credit policies:

| Client (demo) | Market | Product |
|---|---|---|
| Factoring Litoral | Brazil 🇧🇷 | Invoice discounting (*desconto de duplicatas*) |
| Bayview Community Credit Union | US 🇺🇸 | Direct auto loans |

Switching clients means swapping the **skill** (`config/clients/<id>/policy.md`). The pipeline code stays the same.

## Pipeline

```
Documents → Intake agent → External checks → Metrics (code) → Policy agent (skill)
          → Guardrail (code) → Memo writer → QA agent → Human review → Client
```

- **Intake agent** (Claude): extracts structured fields from text or PDF documents.
- **External checks**: live Receita Federal CNPJ lookups via BrasilAPI, with ReceitaWS as fallback. Simulated CNPJs are never sent.
- **Metrics (code)**: DTI, LTV, concentration, amortization and similar figures are computed in TypeScript, never by the model.
- **Policy agent** (Claude + skill): evaluates every rule and cites evidence for each.
- **Guardrail (code)**: recomputes every rule deterministically. If the agent and the guardrail disagree, the stricter outcome wins and the file is flagged for a human.
- **Memo writer** (Claude): drafts the credit memo in the client's language.
- **QA agent** (Claude): checks the memo against the evidence before anyone sees it.
- **Human review**: an analyst signs off or sends the file back.

## Delivery & QA tab

- Kickoff notes per client: goal, scope, success criteria
- **Test suite**: golden cases with the expected decision and ground-truth fields, reporting decision accuracy, field-level extraction accuracy and guardrail disagreements
- **Go-live checklist**: the first three items are checked automatically from the test suite

## Data

The companies and people in the documents are **fictional**, and all documents are marked `SIMULATED`. Debtor CNPJs (Petrobras, Vale, WEG, Ambev, Magazine Luiza, JBS) are real and are looked up live. You can also enter any real CNPJ for the cedente.

## Run locally

```bash
npm install
cp .env.example .env.local   # add ANTHROPIC_API_KEY
npm run dev                  # http://localhost:3000
```

Without an API key the app runs in **demo mode**: the agents are replaced by deterministic stand-ins, so the UI works end to end.

## Add a client

1. `config/clients/<id>/client.json`: name, language, extraction schema, rules, kickoff notes, go-live checklist
2. `config/clients/<id>/policy.md`: the credit policy as a skill
3. `lib/clients/<module>.ts`: deterministic metrics and guardrail rules (or reuse an existing module)
4. Register it in `lib/clients/index.ts` and `lib/catalog.ts`, then add golden cases in `data/cases/`

Built with Claude Code.
