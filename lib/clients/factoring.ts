import { lookupCnpj } from '../brasilapi';
import type { ClientModule, ExternalCheck, RuleResult } from '../types';
import { band, brl, days, onlyDigits, round } from '../util';

type Titulo = { numero_nf: string; sacado_nome: string; sacado_cnpj: string; valor: number; emissao: string; vencimento: string };

const titulosOf = (x: Record<string, any>): Titulo[] => (Array.isArray(x.titulos) ? x.titulos : []);

export const factoring: ClientModule = {
  computeMetrics(x, analysisDate) {
    const titulos = titulosOf(x);
    const total = titulos.reduce((s, t) => s + Number(t.valor || 0), 0);
    const bySacado = new Map<string, { nome: string; valor: number }>();
    for (const t of titulos) {
      const k = onlyDigits(t.sacado_cnpj) || t.sacado_nome;
      const cur = bySacado.get(k) ?? { nome: t.sacado_nome, valor: 0 };
      cur.valor += Number(t.valor || 0);
      bySacado.set(k, cur);
    }
    const top = [...bySacado.values()].sort((a, b) => b.valor - a.valor)[0];
    const nfCount = new Map<string, number>();
    titulos.forEach((t) => nfCount.set(String(t.numero_nf), (nfCount.get(String(t.numero_nf)) ?? 0) + 1));
    const prazos = titulos.map((t) => days(analysisDate, t.vencimento));
    const dre = Number(x.faturamento_anual_dre || 0);
    const ficha = Number(x.faturamento_ficha_cadastral || 0);

    return {
      idade_anos: x.data_abertura ? round(days(x.data_abertura, analysisDate) / 365.25, 2) : -1,
      valor_total: total,
      maior_sacado: top?.nome ?? '',
      concentracao_max_pct: total ? round((top.valor / total) * 100, 1) : 0,
      operacao_pct_faturamento: dre ? round((total / dre) * 100, 1) : 999,
      divergencia_faturamento_pct: dre ? round((Math.abs(dre - ficha) / dre) * 100, 1) : 999,
      prazo_min_dias: prazos.length ? Math.min(...prazos) : 0,
      prazo_max_dias: prazos.length ? Math.max(...prazos) : 0,
      nf_duplicadas: [...nfCount.entries()].filter(([, n]) => n > 1).map(([nf]) => nf),
      emissao_futura: titulos.filter((t) => t.emissao > analysisDate).map((t) => t.numero_nf),
      vencimento_antes_emissao: titulos.filter((t) => t.vencimento < t.emissao).map((t) => t.numero_nf),
    };
  },

  async externalChecks(x, { liveCnpj }) {
    const cedente = liveCnpj || x.cedente_cnpj;
    const sacados = new Map<string, string>();
    titulosOf(x).forEach((t) => sacados.set(onlyDigits(t.sacado_cnpj), t.sacado_cnpj));
    const jobs: Promise<ExternalCheck>[] = [];
    if (cedente) jobs.push(lookupCnpj(cedente, 'cedente'));
    sacados.forEach((fmt) => jobs.push(lookupCnpj(fmt, 'sacado')));
    return Promise.all(jobs);
  },

  evaluateRules(x, m, ext, analysisDate) {
    const r: RuleResult[] = [];
    const ced = ext.find((e) => e.role === 'cedente');
    const opened = ced?.openedAt || x.data_abertura;
    const idade = opened ? round(days(opened, analysisDate) / 365.25, 2) : -1;
    r.push({
      id: 'R1_tempo_atividade',
      outcome: idade < 0 ? 'REVIEW' : idade >= 3 ? 'PASS' : idade >= 2 ? 'REVIEW' : 'DECLINE',
      value: `${idade} anos`,
      evidence: `Abertura ${opened ?? 'n/d'} (${ced?.openedAt ? 'Receita' : 'documento'}) → ${idade} anos`,
    });

    const prot = Number(x.protestos_ativos_valor || 0);
    r.push({
      id: 'R2_protestos_ativos',
      outcome: prot === 0 ? 'PASS' : prot <= 10_000 ? 'REVIEW' : 'DECLINE',
      value: brl(prot),
      evidence: `Protestos ativos: ${brl(prot)}`,
    });

    const quit = Number(x.protestos_quitados_12m || 0);
    r.push({ id: 'R3_protestos_quitados', outcome: quit === 0 ? 'PASS' : 'REVIEW', value: String(quit), evidence: `${quit} protesto(s) quitado(s) em 12 meses` });

    r.push({
      id: 'R4_concentracao_sacado',
      outcome: band(Number(m.concentracao_max_pct), 40, 60),
      value: `${m.concentracao_max_pct}%`,
      evidence: `Maior sacado: ${m.maior_sacado} = ${m.concentracao_max_pct}% de ${brl(Number(m.valor_total))}`,
    });

    r.push({
      id: 'R5_limite_operacao',
      outcome: band(Number(m.operacao_pct_faturamento), 10, 20),
      value: `${m.operacao_pct_faturamento}%`,
      evidence: `${brl(Number(m.valor_total))} / ${brl(Number(x.faturamento_anual_dre))} (DRE) = ${m.operacao_pct_faturamento}%`,
    });

    const prazoOk = Number(m.prazo_min_dias) >= 15 && Number(m.prazo_max_dias) <= 120;
    r.push({
      id: 'R6_prazo_titulos',
      outcome: prazoOk ? 'PASS' : 'REVIEW',
      value: `${m.prazo_min_dias}–${m.prazo_max_dias} dias`,
      evidence: `Prazo a decorrer entre ${m.prazo_min_dias} e ${m.prazo_max_dias} dias (faixa 15–120)`,
    });

    const dup = m.nf_duplicadas as string[];
    const fut = m.emissao_futura as string[];
    const inv = m.vencimento_antes_emissao as string[];
    const problems = [
      dup.length ? `NF duplicada: ${dup.join(', ')}` : '',
      fut.length ? `emissão após a data da análise: NF ${fut.join(', ')}` : '',
      inv.length ? `vencimento antes da emissão: NF ${inv.join(', ')}` : '',
    ].filter(Boolean);
    r.push({
      id: 'R7_integridade_titulos',
      outcome: problems.length ? 'DECLINE' : 'PASS',
      value: problems.length ? `${problems.length} problema(s)` : 'OK',
      evidence: problems.length ? problems.join('; ') : 'Nenhuma NF duplicada, datas coerentes',
    });

    r.push({
      id: 'R8_consistencia_documental',
      outcome: Number(m.divergencia_faturamento_pct) <= 10 ? 'PASS' : 'REVIEW',
      value: `${m.divergencia_faturamento_pct}%`,
      evidence: `DRE ${brl(Number(x.faturamento_anual_dre))} vs. ficha ${brl(Number(x.faturamento_ficha_cadastral))} → divergência ${m.divergencia_faturamento_pct}%`,
    });

    const sac = ext.filter((e) => e.role === 'sacado');
    const notActive = sac.filter((e) => (e.source === 'BrasilAPI' || e.source === 'ReceitaWS') && e.status !== 'ATIVA');
    const unverified = sac.filter((e) => e.source === 'simulated' || e.source === 'unavailable');
    r.push({
      id: 'R9_situacao_sacados',
      outcome: notActive.length ? 'REVIEW' : unverified.length ? 'WARN' : 'PASS',
      value: `${sac.length - unverified.length}/${sac.length} verificados`,
      evidence: notActive.length
        ? `Sacado(s) não ATIVA: ${notActive.map((e) => `${e.name} (${e.status})`).join(', ')}`
        : unverified.length
          ? `${unverified.length} de ${sac.length} sacado(s) não verificado(s) (simulado ou consulta indisponível)${sac.length > unverified.length ? '; demais ATIVA' : ''}`
          : 'Todos os sacados com situação ATIVA na Receita',
    });
    return r;
  },
};
