import type { ClientModule, RuleResult } from '../types';
import { band, days, round, usd } from '../util';

const PERIODS: Record<string, number> = { weekly: 52, biweekly: 26, semimonthly: 24, monthly: 12 };

export function monthlyPayment(principal: number, aprPct: number, months: number) {
  const r = aprPct / 100 / 12;
  if (!months) return 0;
  if (r === 0) return principal / months;
  return (principal * r) / (1 - Math.pow(1 + r, -months));
}

export const creditUnion: ClientModule = {
  computeMetrics(x) {
    const periods = PERIODS[String(x.pay_frequency || '').toLowerCase().replace(/[^a-z]/g, '')] ?? 0;
    const verified = (Number(x.pay_period_gross || 0) * periods) / 12;
    const payment = monthlyPayment(Number(x.loan_amount || 0), Number(x.apr || 0), Number(x.term_months || 0));
    const debt = Number(x.existing_monthly_debt || 0);
    return {
      verified_monthly_income: round(verified, 2),
      new_monthly_payment: round(payment, 2),
      dti_pct: verified ? round(((debt + payment) / verified) * 100, 1) : 999,
      ltv_pct: x.vehicle_value ? round((Number(x.loan_amount) / Number(x.vehicle_value)) * 100, 1) : 999,
      income_variance_pct: verified ? round((Math.abs(Number(x.stated_monthly_income || 0) - verified) / verified) * 100, 1) : 999,
    };
  },

  async externalChecks() {
    return [
      {
        role: 'credit bureau',
        source: 'document',
        note: 'Demo uses the simulated credit report in the file. Production: live bureau pull (Experian/Equifax/TransUnion) via the client’s existing contract.',
      },
    ];
  },

  evaluateRules(x, m, _ext, analysisDate) {
    const r: RuleResult[] = [];
    const score = Number(x.credit_score || 0);
    r.push({
      id: 'U1_credit_score',
      outcome: score >= 680 ? 'PASS' : score >= 620 ? 'REVIEW' : 'DECLINE',
      value: String(score),
      evidence: `FICO ${score} (pass ≥ 680, review 620–679)`,
    });
    r.push({
      id: 'U2_dti',
      outcome: band(Number(m.dti_pct), 40, 45),
      value: `${m.dti_pct}%`,
      evidence: `(${usd(Number(x.existing_monthly_debt))} + ${usd(Number(m.new_monthly_payment))}) / ${usd(Number(m.verified_monthly_income))} = ${m.dti_pct}%`,
    });
    r.push({
      id: 'U3_ltv',
      outcome: band(Number(m.ltv_pct), 110, 125),
      value: `${m.ltv_pct}%`,
      evidence: `${usd(Number(x.loan_amount))} / ${usd(Number(x.vehicle_value))} = ${m.ltv_pct}%`,
    });
    const emp = Number(x.employment_months || 0);
    r.push({ id: 'U4_employment', outcome: emp >= 12 ? 'PASS' : 'REVIEW', value: `${emp} mo`, evidence: `${emp} months at current employer (min 12)` });
    r.push({
      id: 'U5_income_verification',
      outcome: Number(m.income_variance_pct) <= 10 ? 'PASS' : 'REVIEW',
      value: `${m.income_variance_pct}%`,
      evidence: `Stated ${usd(Number(x.stated_monthly_income))} vs. verified ${usd(Number(m.verified_monthly_income))} → ${m.income_variance_pct}% variance`,
    });
    const bk = x.bankruptcy_discharge_date && x.bankruptcy_discharge_date !== 'null' ? String(x.bankruptcy_discharge_date) : null;
    const yrs = bk ? round(days(bk, analysisDate) / 365.25, 1) : null;
    r.push({
      id: 'U6_bankruptcy',
      outcome: yrs !== null && yrs < 7 ? 'DECLINE' : 'PASS',
      value: bk ?? 'none',
      evidence: bk ? `Bankruptcy discharged ${bk} (${yrs} years ago, limit 7)` : 'No bankruptcy on credit report',
    });
    return r;
  },
};
