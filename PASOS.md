# Pasos para ponerlo online (≈20 min)

## 1. Abrirlo en Claude Code
```bash
unzip credit-agent-desk.zip && cd credit-agent-desk
npm install
cp .env.example .env.local     # pega tu ANTHROPIC_API_KEY en .env.local
npm run dev                    # abre http://localhost:3000
claude                         # Claude Code ya lee CLAUDE.md con todo el contexto
```
Prueba rápida: corre los 6 casos y la "Run test suite" en las dos pestañas de cliente. Tiene que dar 3/3 en cada uno.

## 2. Verificar los CNPJ reales (en local, con internet)
En el caso "Metalúrgica Litoral", la regla "Situação cadastral dos sacados" debería pasar de WARN a **PASS** cuando BrasilAPI responda. Abre el paso "External checks" y confirma que los nombres que devuelve la Receita coinciden con Petrobras, Vale y WEG. Si alguno no coincide, pídele a Claude Code que lo corrija en `data/cases/`.

## 3. Subir a GitHub
```bash
git init && git add . && git commit -m "Credit Agent Desk — MVP"
gh repo create credit-agent-desk --public --source=. --push
```

## 4. Deploy en Vercel
1. vercel.com → Add New → Project → importa el repo.
2. En Environment Variables agrega `ANTHROPIC_API_KEY` (y opcionalmente `ANTHROPIC_MODEL`).
3. Deploy. Abre el link y confirma que arriba aparece "Live — Claude agents".

## 5. Antes de mandarlo
- Corre la test suite en modo live. Si algún caso falla, ese es tu mejor material para la entrevista: "esto encontró el guardrail y así lo corregí".
- Graba el walkthrough de 3 minutos siguiendo DEMO-SCRIPT.md (Loom sirve).
- Para el hiring manager: link de la app + link del video + link del repo.

## Costo
Cada análisis hace 4 llamadas a Claude, unos pocos centavos de dólar. La test suite completa (6 casos) cuesta menos de US$ 1.
