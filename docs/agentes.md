# Los agentes de Credit Agent Desk, en detalle

Esta guía explica qué hace cada paso del análisis de crédito: qué recibe, qué instrucciones sigue, qué devuelve y quién lo controla. Está escrita a partir del código actual. Si cambias un agente, actualiza también esta página.

> **Idea central del producto:** los agentes de IA *leen, interpretan y redactan*. Los números y la decisión final los controla **código determinístico** (siempre da el mismo resultado con los mismos datos). Así se puede demostrar que lo que entregan los agentes es correcto.

---

## 1. El flujo completo

Cada análisis pasa por 7 pasos, en este orden. Cuatro son agentes de Claude (🤖) y tres son código sin IA (⚙️):

```
 Documentos del cliente
        │
        ▼
 ① 🤖 Intake ─────────── lee los documentos y extrae los datos
        │
        ▼
 ② ⚙️ External checks ── consulta la Receita Federal (CNPJ)
        │
        ▼
 ③ ⚙️ Metrics ────────── calcula los números (%, días, ratios)
        │
        ▼
 ④ 🤖 Policy ─────────── aplica la política de crédito regla por regla
        │
        ▼
 ⑤ ⚙️ Guardrail ──────── recalcula las mismas reglas en código y compara
        │
        ▼
 ⑥ 🤖 Memo ───────────── redacta el informe de crédito
        │
        ▼
 ⑦ 🤖 QA ─────────────── revisa el informe antes de que alguien lo vea
        │
        ▼
 Revisión humana → Cliente
```

El orden vive en [`lib/pipeline.ts`](../lib/pipeline.ts). Cada paso envía un evento a la pantalla cuando empieza y cuando termina; por eso en la app ves los pasos encenderse uno por uno.

### Dónde está cada cosa

| Qué | Archivo |
|---|---|
| Orden de los pasos | [`lib/pipeline.ts`](../lib/pipeline.ts) |
| Instrucciones (prompts) de los 4 agentes | [`lib/agents.ts`](../lib/agents.ts) |
| Política de crédito de cada cliente (la "skill") | [`config/clients/<cliente>/policy.md`](../config/clients/) |
| Campos que debe extraer el Intake | `extractionSchema` en [`config/clients/<cliente>/client.json`](../config/clients/) |
| Métricas y guardrail de cada cliente | [`lib/clients/factoring.ts`](../lib/clients/factoring.ts), [`lib/clients/creditunion.ts`](../lib/clients/creditunion.ts) |
| Consulta de CNPJ | [`lib/brasilapi.ts`](../lib/brasilapi.ts) |
| Casos de prueba con la respuesta correcta | [`data/cases/`](../data/cases/) |

---

## 2. Vocabulario mínimo

**Factoring (Brasil):**
- **Cedente**: la empresa que pide el dinero. Vende sus facturas por cobrar a la factoring.
- **Sacado**: el cliente del cedente, el que debe pagar la factura (por ejemplo, Petrobras).
- **Duplicata / título / NF**: la factura que se vende.
- **Borderô**: la lista de facturas que el cedente quiere vender en esta operación.
- **DRE**: el estado de resultados (cuánto facturó la empresa).
- **Ficha cadastral**: el formulario donde el cedente declara sus datos.
- **Protesto**: registro público de una deuda impaga.

**Credit union (EE. UU.):**
- **FICO**: puntaje de crédito.
- **DTI** (*debt-to-income*): qué parte del ingreso mensual se va en deudas.
- **LTV** (*loan-to-value*): préstamo dividido por el valor del auto.

**Resultados de una regla:** `PASS` (cumple), `WARN` (cumple, con una nota), `REVIEW` (necesita a un analista), `DECLINE` (viola la política).

**Decisión final:** `APPROVE`, `REVIEW` o `DECLINE`.

---

## 3. Los pasos, uno por uno

### ① Agente de Intake (recepción de documentos) 🤖

**Para qué sirve:** convertir documentos escritos para personas (fichas, estados financieros, informes, listas de facturas) en datos estructurados que el resto del sistema puede usar.

**Qué recibe:**
- Todos los documentos del caso. Pueden ser texto o PDF; los PDF se le envían a Claude como documento.
- El esquema de campos del cliente (`extractionSchema` en `client.json`).

**Sus instrucciones** ([`intakeAgent` en `lib/agents.ts`](../lib/agents.ts)):
1. Usar **solo** lo que está escrito. Si un campo no aparece, devolver `null`.
2. Fechas en formato `AAAA-MM-DD`. Montos y cantidades como números simples, sin "R$" ni separadores de miles.
3. Si dos documentos no coinciden, extraer cada valor en su campo. **Nunca "corregir" una discrepancia.**
4. Conservar las filas duplicadas tal como aparecen: **los duplicados son evidencia.**
5. Devolver solo un objeto JSON con exactamente los campos del esquema.

Las reglas 3 y 4 son a propósito. Si el agente "arreglara" los datos, escondería justo lo que la política tiene que detectar, como una factura duplicada o un faturamento que no coincide entre documentos.

**Qué devuelve (factoring):** nombre y CNPJ del cedente, fecha de apertura, faturamento según la DRE, faturamento según la ficha, valor de protestos activos, protestos pagados en 12 meses y la lista de títulos (número de NF, sacado, CNPJ del sacado, valor, emisión, vencimiento).

**Qué devuelve (credit union):** nombre, FICO, ingreso declarado, ingreso bruto por período del recibo de sueldo, frecuencia de pago, deuda mensual existente, meses en el empleo, fecha de quiebra, monto del préstamo, plazo, tasa y valor del vehículo.

**Quién lo controla:** en la suite de pruebas, cada campo extraído se compara con la respuesta correcta guardada en el caso (`groundTruth`). De ahí sale la **precisión de extracción** que ves en Delivery & QA (por ejemplo, "100% (31)" = 31 campos revisados, todos correctos).

---

### ② External checks (consultas externas) ⚙️

**Para qué sirve:** traer datos oficiales que no dependen de lo que diga el cedente.

**Qué hace** ([`lib/brasilapi.ts`](../lib/brasilapi.ts)):
- Para el cedente y para cada sacado, consulta el CNPJ en la Receita Federal a través de **BrasilAPI**. Si BrasilAPI no responde, prueba con **ReceitaWS**.
- Trae la razón social, la situación cadastral (por ejemplo `ATIVA`), la fecha de inicio de actividad, la actividad y la ciudad.
- **Los CNPJ simulados nunca se envían.** Los cedentes ficticios usan dígitos verificadores inválidos a propósito (`11.111.111/0001-11`); el código los detecta y los marca como `simulated` sin consultar.

**Por qué no es un agente:** es una consulta a una fuente oficial; no hay nada que interpretar.

En el cliente de EE. UU. no hay consultas externas en vivo en esta fase: se usa el informe de crédito simulado del expediente.

---

### ③ Metrics (cálculo de métricas) ⚙️

**Para qué sirve:** calcular todos los números de los que depende la decisión.

**Regla de oro del proyecto: los números nunca los calcula el modelo.** Un modelo de lenguaje puede equivocarse en una división; el código no.

**Qué calcula en factoring** ([`computeMetrics` en `lib/clients/factoring.ts`](../lib/clients/factoring.ts)):
- Antigüedad de la empresa en años.
- Valor total del borderô.
- El sacado más grande y su **concentración** (% del borderô).
- La operación como **% del faturamento** de la DRE.
- La **divergencia de faturamento** entre la DRE y la ficha.
- Plazo mínimo y máximo de los títulos, en días desde la fecha de análisis.
- NF duplicadas, emisiones con fecha futura y vencimientos anteriores a la emisión.

**Qué calcula en credit union** ([`lib/clients/creditunion.ts`](../lib/clients/creditunion.ts)): ingreso verificado, cuota mensual del préstamo nuevo, **DTI**, **LTV** y diferencia entre ingreso declarado y verificado.

---

### ④ Agente de Policy (política de crédito) 🤖

**Para qué sirve:** hacer el trabajo del analista: aplicar la política del cliente regla por regla y justificar cada resultado con evidencia.

**Qué recibe:**
- La **skill** del cliente: su política escrita en [`policy.md`](../config/clients/factoring-santos/policy.md). Va como instrucción de sistema.
- Los datos extraídos por el Intake.
- Las métricas calculadas, marcadas como "determinísticas, confía en ellas".
- El resultado de las consultas externas.
- La fecha del análisis.

**Sus instrucciones** ([`policyAgent` en `lib/agents.ts`](../lib/agents.ts) + `policy.md`):
- Evaluar **todas** las reglas, en el orden definido.
- No inventar datos. Si falta información para una regla, marcarla `REVIEW` y decir qué falta.
- Cada regla debe citar el número que la sustenta.
- Devolver JSON: una lista de reglas (`id`, `outcome`, `value`, `evidence`), la decisión y una justificación de 2–3 frases.

**Las reglas de Factoring Litoral (R1–R9):**

| Regla | Qué mira | PASS | REVIEW | DECLINE |
|---|---|---|---|---|
| R1 | Antigüedad del cedente | ≥ 3 años | 2–3 años | < 2 años |
| R2 | Protestos activos | R$ 0 | hasta R$ 10.000 | > R$ 10.000 |
| R3 | Protestos pagados en 12 meses | 0 | ≥ 1 | — |
| R4 | Concentración en un solo sacado | ≤ 40% | 40–60% | > 60% |
| R5 | Borderô / faturamento DRE | ≤ 10% | 10–20% | > 20% |
| R6 | Plazo de los títulos | todos entre 15 y 120 días | alguno fuera | — |
| R7 | Integridad (NF duplicada, fechas imposibles) | ningún problema | — | cualquier problema |
| R8 | Divergencia DRE vs. ficha | ≤ 10% | > 10% | — |
| R9 | Situación cadastral de los sacados | todos ATIVA | alguno no ATIVA | — |

**Las reglas de Bayview Credit Union (U1–U6):** FICO, DTI, LTV, meses de empleo, verificación de ingreso y quiebra en los últimos 7 años. La política pide además no mencionar ninguna característica protegida (*fair lending*).

**Cómo se decide:** cualquier `DECLINE` → **DECLINE**. Si no, cualquier `REVIEW` → **REVIEW**. Si no → **APPROVE**. Los `WARN` no cambian la decisión, pero se mencionan.

**Ejemplo real** (caso Embalagens Baixada, corrida en vivo):
> R4 · REVIEW · 55,0% — "Sacado Ambev S.A. = 55,0% do borderô (R$ 66.000 de R$ 120.000), acima de 40% e abaixo de 60%."

**Por qué es un agente si las reglas son fijas:** porque en un caso real los datos no llegan limpios, y el agente explica su razonamiento en lenguaje de analista. Pero como un modelo puede equivocarse, existe el paso siguiente.

---

### ⑤ Guardrail (control determinístico) ⚙️

**Para qué sirve:** comprobar que el agente de Policy no se equivocó. Es la pieza que hace confiable al sistema.

**Qué hace** ([`evaluateRules` en `lib/clients/*.ts`](../lib/clients/) + el paso `guardrail` en `lib/pipeline.ts`):
1. Recalcula **las mismas reglas** con lógica fija en TypeScript, con los mismos umbrales de `policy.md`.
2. Compara regla por regla con lo que dijo el agente.
3. Calcula la decisión del guardrail con el mismo criterio.
4. **Decisión final = la más estricta de las dos** (`stricter(...)` en [`lib/util.ts`](../lib/util.ts)). Si el agente dice APPROVE y el guardrail dice REVIEW, queda REVIEW.
5. Si hubo cualquier diferencia, el caso se marca con **disagreement** (divergencia) para que lo vea una persona.

Esta regla está en `CLAUDE.md` como invariante: **nunca se relaja.** Si el agente se equivoca, el error siempre va hacia el lado seguro.

**Para que funcione:** los ids de las reglas (`R1_tempo_atividade`, `U2_dti`, …) tienen que ser idénticos en `policy.md`, `client.json` y el módulo del guardrail.

---

### ⑥ Agente de Memo (redactor del informe) 🤖

**Para qué sirve:** escribir el informe de crédito (*parecer* / *credit memo*) que lee el comité o el analista.

**Qué recibe:** la **decisión final** (ya ajustada por el guardrail), si hubo divergencia, los resultados de cada regla, los datos extraídos y las consultas externas.

**Sus instrucciones** ([`memoAgent` en `lib/agents.ts`](../lib/agents.ts)):
- Escribir en el idioma del cliente: portugués de Brasil para la factoring, inglés para la credit union.
- Formato Markdown con estas secciones: encabezado de una línea con la decisión, **Resumen** (2–3 frases), **Hallazgos clave** (cada uno con un número de la evidencia), **Condiciones / próximos pasos** y **Fuentes de datos**.
- Máximo 220 palabras.
- Usar solo la evidencia entregada; **nunca agregar hechos**.
- Si hubo divergencia con el guardrail, decir claramente que el caso va a revisión humana y por qué.

**Qué devuelve:** texto libre en Markdown (no JSON).

---

### ⑦ Agente de QA (revisor de calidad) 🤖

**Para qué sirve:** atrapar errores **antes** de que el informe llegue al cliente. Es la "segunda mirada".

**Qué recibe:** el memo, la decisión final, las reglas según el agente de Policy, las reglas según el guardrail y los datos extraídos.

**Qué revisa** ([`qaAgent` en `lib/agents.ts`](../lib/agents.ts)):
1. Que cada número del memo coincida con la evidencia.
2. Que la decisión del memo sea igual a la decisión final.
3. Que no haya afirmaciones sin respaldo.
4. Cualquier regla en la que el agente de Policy y el guardrail no coincidan.
5. Lo que marcaría un analista cuidadoso: señales de fraude, documentos inconsistentes.

Debe ser estricto pero **no inventar problemas**.

**Qué devuelve:** un veredicto (`PASS` o `NEEDS_HUMAN_ATTENTION`) y una lista de problemas con severidad (`high`, `medium`, `low`).

**Control extra en código:** antes de sumar lo que encontró el agente, `pipeline.ts` agrega automáticamente un problema de severidad `high` por cada divergencia del guardrail. Y si hay **cualquier** problema `high`, el veredicto pasa a `NEEDS_HUMAN_ATTENTION` aunque el agente haya dicho PASS. Esos son los números de la columna "QA issues" en Delivery & QA.

---

## 4. Detalles técnicos que conviene saber

**Modelo:** todos los agentes usan `claude-sonnet-5-5`, salvo que la variable `ANTHROPIC_MODEL` diga otro.

**Límite de respuesta por agente:** Intake 3.000 tokens, Policy 2.500, QA 1.500, Memo 1.200.

**Reintento cuando la respuesta no es JSON:** los agentes que deben responder en JSON (Intake, Policy, QA) usan la función `askJson`. Si la respuesta no se puede leer, guarda la respuesta original en el log del servidor y vuelve a llamar al agente una vez. Esto se agregó porque en las pruebas en vivo el agente de Policy a veces mezclaba un JSON incompleto con una corrección dentro de la misma respuesta.

**Modo demo (sin API key):** si no hay `ANTHROPIC_API_KEY`, los agentes se reemplazan por sustitutos determinísticos. El Intake usa la respuesta correcta del caso, el Policy usa el guardrail, y el Memo y el QA se arman con plantillas. Sirve para mostrar la interfaz sin gastar, pero **no prueba a los agentes**: para eso hay que correr en modo en vivo.

**Evaluación (la suite de pruebas):** cada caso de [`data/cases/`](../data/cases/) trae la decisión esperada y los campos correctos. Al correr la suite se mide:
- **Decisiones correctas**: la decisión final coincide con la esperada.
- **Precisión de extracción**: los campos del Intake coinciden con `groundTruth`.
- **Divergencias con el guardrail**: cuántas veces el agente de Policy y el código no coincidieron.

Las tres primeras casillas del checklist de go-live se marcan solas con estos resultados.

---

## 5. Si quieres cambiar algo

| Quiero… | Cambio |
|---|---|
| Cambiar un umbral de la política (p. ej. concentración 40% → 35%) | `policy.md` **y** el guardrail en `lib/clients/*.ts`, con el mismo valor. Después, `npm run build` y la suite. |
| Agregar una regla | `policy.md`, `rules` en `client.json` y `evaluateRules` en el guardrail, con el mismo id en los tres. |
| Extraer un campo nuevo | `extractionSchema` en `client.json`, y agregarlo al `groundTruth` de los casos. |
| Cambiar cómo escribe el memo | El texto `system` de `memoAgent` en `lib/agents.ts`. |
| Agregar un cliente | Ver "Add a client" en el [README](../README.md). |

Después de cualquier cambio: `npm run build` y correr la suite en la UI. Tiene que dar 6/6.
