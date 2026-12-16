# CLAUDE.md — Credit Agent Desk

Context for Claude Code working in this repo.

## What this is
A demo of an AI credit-analysis product: a multi-agent pipeline plus a delivery/QA layer.
Owner: Emanuel Rios. It has two purposes:
1. A demo for a hiring manager at a US AI-lending startup (role: AI Project / Delivery Manager).
   The point to land: "I can take a client from kickoff to production and validate what the agents deliver."
2. The base of Emanuel's own product: AI credit analysis for Brazilian factorings.

## Architecture (keep it this way)
- `lib/pipeline.ts`: orchestrates the steps and streams NDJSON events to the UI
- `lib/agents.ts`: the 4 Claude calls (intake, policy, memo, QA) plus mock-mode stand-ins
- `lib/clients/*.ts`: **deterministic** metrics and guardrail rules per client. Numbers are never computed by the model.
- `config/clients/<id>/policy.md`: the client's credit policy as a skill. `scripts/build-skills.mjs` compiles it into `lib/generated/skills.ts` (runs automatically on dev and build).
- `config/clients/<id>/client.json`: extraction schema, rule ids, kickoff notes, go-live checklist
- `data/cases/*.json`: golden cases (simulated documents + groundTruth + expected decision)
- `app/page.tsx`: single-page UI (Run analysis / Delivery & QA / How it works), EN/PT toggle

## Invariants
- Policy rule ids in `policy.md`, `client.json` and the guardrail module must match exactly.
- When the agent and guardrail disagree, `finalDecision = stricter(...)` and the file is flagged. Never relax this.
- Every document in `data/cases` stays marked `[DOCUMENTO SIMULADO]` / `[SIMULATED DOCUMENT]`.
- Real CNPJs only for well-known debtors (sacados). Cedentes and applicants are fictional. Never attach a negative decision to a real company.
- Simulated CNPJs use invalid check digits on purpose (`11.111.111/0001-11`), so they are never sent to external APIs.
- After any change, run `npm run build`, then run the test suite in the UI. It must show 6/6 correct.

## Env
- `ANTHROPIC_API_KEY`: required for live agents. Without it the app runs in mock mode.
- `ANTHROPIC_MODEL`: defaults to `claude-sonnet-5-5`

## Roadmap (next, in order)
1. Deploy to Vercel and check live mode with real CNPJ lookups. Confirm R9 shows PASS for the real sacados.
2. Record a 2–3 min walkthrough video (see DEMO-SCRIPT.md).
3. Parallelize where safe (memo and QA prompt caching; intake on a smaller model if accuracy holds).
4. Add more golden cases (target 10 per client), including one built to make the intake agent err, to show the guardrail catching it.
5. Phase 2 data sources for Brazil: protestos (CENPROT), lawsuits (Escavador/Jusbrasil), bureau (Serasa/Boa Vista) through MCP servers.
6. Refactor the pipeline onto the Claude Agent SDK with one skill per client, for the factoring product.
7. Multi-tenant: auth, per-client storage, audit log of every decision.
