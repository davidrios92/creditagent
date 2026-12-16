# Demo script (3 minutes, English)

**0:00 — Frame it (15s)**
"I built this to show how I'd run delivery for an AI lending product: agents do the analysis, and I make sure what they deliver is correct before it reaches the client."

**0:15 — Two clients, one engine (20s)**
Show both client cards. "Same pipeline, two clients: a US credit union doing auto loans, and a Brazilian factoring. The difference is the skill, the client's credit policy written as a file. Onboarding a client means writing their skill and golden cases, not rebuilding the product."

**0:35 — Run a case (60s)**
US Credit Union → Priya Raman → Run agents. Narrate as the steps light up:
- Intake agent reads the application, paystub, credit report and purchase agreement.
- Metrics are computed in code, not by the model: DTI, LTV, payment.
- The policy agent applies the skill rule by rule, with evidence for each.
- **The guardrail recomputes every rule in code.** If it disagrees with the agent, the stricter outcome wins and a human gets flagged.
- Memo, then QA agent, then human sign-off. "Nothing reaches the client without a person."
Result: REVIEW, DTI 42.5%.

**1:35 — Brazil + live data (30s)**
Switch to Factoring → Comercial Praia Grande. Point out the live Receita Federal lookups on real debtors, and the red flags: duplicated invoice, revenue that doesn't match across documents, active protests. DECLINE.

**2:05 — Delivery & QA tab (40s)**
Kickoff notes, then Run test suite. "This is how I'd decide a client is ready for production: decision accuracy on golden cases, field-level extraction accuracy, zero unexplained guardrail disagreements. The first three go-live items check themselves; the rest are sign-offs I own with the client."

**2:45 — Close (15s)**
"This maps to what I already do at Awin: technical checklists and UAT before launch, 45 days of post-launch ownership, and an agent that monitors tracking quality and opens tickets. I'd bring the same discipline to your clients."
