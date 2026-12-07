import { REPORT_CSS } from './report-styles';
import { renderBioimpedancePages } from './bioimpedance-analysis';
import { formatShortDate, renderBarChartSvg, renderChartCard, renderLineChartSvg, renderMetricChart, renderPieChartSvg } from './report-charts';
import {
  assessBasalMetabolicRate,
  assessBloodPressure,
  assessBmi,
  assessSkeletalMusclePercent,
  assessVisceralFat,
  assessWaistHipRatio,
  assessWeight,
  bodyAgeDifference,
  deriveComposition,
  formatPlain,
} from './evaluation-references';
import type {
  ClientEvaluationReportData,
  EvaluationReportCore,
  ProfessionalEvaluationReportData,
  ReportMeasurements,
  ReportSeriesPoint,
} from './report-types';

/**
 * Nomes/notas vêm do banco (dados do usuário) — escapar sempre antes de
 * colocar no HTML que o Puppeteer renderiza, para nunca deixar uma string
 * como "<script>" virar HTML/JS ativo na página impressa.
 */
function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString('pt-BR');
}

function num(value: number | null, unit = ''): string {
  return value == null ? '—' : `${formatPlain(value)}${unit}`;
}

function signed(value: number | null, unit = ''): string {
  if (value == null) return '—';
  const sign = value > 0 ? '+' : '';
  return `${sign}${formatPlain(value)}${unit}`;
}

/** "46,7 % · 50,3 kg" — percentual e massa do mesmo indicador; mostra só o que existe. */
function percentAndKg(percent: number | null, massKg: number | null): string {
  const parts = [percent != null ? `${formatPlain(percent)} %` : null, massKg != null ? `${formatPlain(massKg)} kg` : null].filter(Boolean);
  return parts.length ? parts.join(' · ') : '—';
}

/** Composição da avaliação atual: valor do aparelho quando há, senão o que as medidas permitem calcular. */
function derivedOf(core: EvaluationReportCore) {
  return deriveComposition({
    sex: core.biologicalSexForCalculation,
    weightKg: core.weightKg,
    bodyFatPercent: core.bodyFatPercent,
    skeletalMuscleMassKg: core.composition?.skeletalMuscleMassKg ?? null,
    muscleMassKg: core.composition?.muscleMassKg ?? null,
    boneMassKg: core.composition?.boneMassKg ?? null,
    bodyWaterPercent: core.composition?.bodyWaterPercent ?? null,
  });
}

function sexLabel(sex: 'male' | 'female' | null): string {
  if (sex === 'male') return 'Masculino';
  if (sex === 'female') return 'Feminino';
  return '—';
}

function daysBetween(fromIso: string, toIso: string): number {
  return Math.round((new Date(toIso).getTime() - new Date(fromIso).getTime()) / 86_400_000);
}

/** Soma das variações de um grupo de medidas (ex.: tórax+cintura+abdômen+quadril) — não inventa uma "média", soma exatamente o que mudou em cada uma. */
function sumDelta(
  previous: Partial<ReportMeasurements>,
  current: Partial<ReportMeasurements>,
  keys: Array<keyof ReportMeasurements>,
): number | null {
  const deltas = keys
    .map((k) => {
      const a = previous[k];
      const b = current[k];
      return a == null || b == null ? null : b - a;
    })
    .filter((v): v is number => v != null);
  if (!deltas.length) return null;
  return Math.round(deltas.reduce((s, v) => s + v, 0) * 100) / 100;
}

const TRUNK_KEYS: Array<keyof ReportMeasurements> = ['chestCm', 'waistCm', 'abdomenCm', 'hipCm'];
const LIMB_KEYS: Array<keyof ReportMeasurements> = [
  'armRightCm',
  'armLeftCm',
  'forearmRightCm',
  'forearmLeftCm',
  'thighRightCm',
  'thighLeftCm',
  'calfRightCm',
  'calfLeftCm',
];

// --- Cabeçalho e identificação (compartilhado pelas duas audiências) ------

function headerBlock(kindLabel: string, professionalName: string, generatedAt: string): string {
  return `
  <header class="report-header">
    <div>
      <div class="brand">Bocado de Nutrição</div>
      <div class="kind">${escapeHtml(kindLabel)}</div>
    </div>
    <div class="meta">
      Gerado em ${formatDate(generatedAt)}<br>
      Profissional: ${escapeHtml(professionalName)}
    </div>
  </header>`;
}

function identityGrid(core: EvaluationReportCore, protocolMethodLabel: string | null): string {
  const protocolLine = protocolMethodLabel
    ? `<div class="tile"><div class="label">Método de avaliação</div><div class="value">${escapeHtml(protocolMethodLabel)}</div></div>`
    : '';
  return `
  <div class="identity-grid">
    <div class="tile"><div class="label">Cliente</div><div class="value">${escapeHtml(core.clientName)}</div></div>
    <div class="tile"><div class="label">Sexo</div><div class="value">${sexLabel(core.biologicalSexForCalculation)}</div></div>
    <div class="tile"><div class="label">Idade / Altura</div><div class="value">${core.ageAtEvaluation ?? '—'} anos · ${core.heightCm} cm</div></div>
    <div class="tile"><div class="label">Data da avaliação</div><div class="value">${formatDate(core.evaluatedAt)}</div></div>
    ${protocolLine}
  </div>`;
}

// --- 1. Resumo das avaliações ---------------------------------------------

function formatDuration(days: number): string {
  const months = Math.floor(days / 30);
  const remDays = days % 30;
  if (months <= 0) return `${remDays}d`;
  return `${months}m ${remDays}d`;
}

interface ResumoPeriod {
  label: string;
  comparison: ReportComparisonLike;
  measurementsDelta: { trunkCm: number | null; limbsCm: number | null } | null;
  currentEvaluatedAt: string;
}

// Estrutura mínima que resumoSection precisa de um ReportComparison — evita importar o tipo completo aqui.
interface ReportComparisonLike {
  previousEvaluatedAt: string | null;
  weightKg: number | null;
  bodyFatPercent: number | null;
  fatMassKg: number | null;
  muscleMassKg: number | null;
  musclePercent: number | null;
  skeletalMuscleMassKg: number | null;
  skeletalMusclePercent: number | null;
}

type Better = 'up' | 'down' | undefined;

interface ResumoRowDef {
  label: string;
  unit: string;
  /** Valor desta avaliação; null = mostra só a diferença (ex.: soma das medidas). */
  current: number | null;
  delta: (period: ResumoPeriod) => number | null;
  /** Diferença complementar entre parênteses (ex.: a mesma gordura em kg). */
  extra?: { delta: (period: ResumoPeriod) => number | null; unit: string };
  better?: Better;
}

const round2 = (value: number) => Math.round(value * 100) / 100;

/** Valor na avaliação de comparação = atual − diferença (as duas vêm do mesmo cálculo no serviço). */
function valueBefore(current: number | null, delta: number | null): number | null {
  return current == null || delta == null ? null : round2(current - delta);
}

function deltaTone(delta: number | null, better: Better): string {
  if (delta == null || delta === 0 || !better) return '';
  return (better === 'down') === delta < 0 ? ' delta-good' : ' delta-bad';
}

function deltaCell(row: ResumoRowDef, period: ResumoPeriod): string {
  const delta = row.delta(period);
  const extra = row.extra ? row.extra.delta(period) : null;
  const extraHtml = row.extra && extra != null ? ` <span class="delta-extra">(${signed(extra, row.extra.unit)})</span>` : '';
  return `<td class="num delta-cell${deltaTone(delta, row.better)}">${signed(delta, row.unit)}${extraHtml}</td>`;
}

function valueCell(value: number | null, unit: string, strong = false): string {
  return `<td class="num${strong ? ' value-now' : ''}">${value == null ? '' : num(value, unit)}</td>`;
}

function resumoRows(core: EvaluationReportCore): ResumoRowDef[] {
  return [
    { label: 'Peso', unit: ' kg', current: core.weightKg, delta: (p) => p.comparison.weightKg },
    {
      label: '% de gordura',
      unit: '%',
      current: core.bodyFatPercent,
      delta: (p) => p.comparison.bodyFatPercent,
      extra: { delta: (p) => p.comparison.fatMassKg, unit: ' kg' },
      better: 'down',
    },
    {
      label: 'Massa muscular',
      unit: ' kg',
      current: core.composition?.muscleMassKg ?? null,
      delta: (p) => p.comparison.muscleMassKg,
      extra: { delta: (p) => p.comparison.musclePercent, unit: '%' },
      better: 'up',
    },
    {
      label: 'Músculo esquelético',
      unit: ' kg',
      current: core.composition?.skeletalMuscleMassKg ?? null,
      delta: (p) => p.comparison.skeletalMuscleMassKg,
      extra: { delta: (p) => p.comparison.skeletalMusclePercent, unit: '%' },
      better: 'up',
    },
    { label: 'Medidas do tronco (soma)', unit: ' cm', current: null, delta: (p) => p.measurementsDelta?.trunkCm ?? null },
    { label: 'Medidas dos membros (soma)', unit: ' cm', current: null, delta: (p) => p.measurementsDelta?.limbsCm ?? null },
  ];
}

/** Quadros em destaque: quanto mudou desde a avaliação anterior, com o antes → agora embaixo. */
function resumoHighlights(rows: ResumoRowDef[], last: ResumoPeriod): string {
  const tiles = rows
    .filter((row) => row.current != null && row.delta(last) != null)
    .map((row) => {
      const delta = row.delta(last);
      const before = valueBefore(row.current, delta);
      return `<div class="diff-tile${deltaTone(delta, row.better)}">
        <div class="diff-tile-label">${row.label}</div>
        <div class="diff-tile-value">${signed(delta, row.unit)}</div>
        <div class="diff-tile-from">${num(before, row.unit)} → ${num(row.current, row.unit)}</div>
      </div>`;
    })
    .join('');
  return tiles ? `<div class="diff-tiles">${tiles}</div>` : '';
}

function headerWithDate(title: string, iso: string | null): string {
  return `<th class="num">${title}${iso ? `<div class="th-date">${formatDate(iso)}</div>` : ''}</th>`;
}

function periodDuration(period: ResumoPeriod): string {
  return period.comparison.previousEvaluatedAt ? formatDuration(daysBetween(period.comparison.previousEvaluatedAt, period.currentEvaluatedAt)) : '—';
}

/**
 * Sem histórico algum: mostra só que é a primeira avaliação, sem inventar
 * comparação nenhuma. Com histórico: valor de antes, valor de agora e a
 * diferença (verde quando melhorou, vermelho quando piorou, onde a direção
 * boa é clara). Com 3+ avaliações (profissional), também a primeira avaliação
 * e a diferença desde ela.
 */
function resumoSection(core: EvaluationReportCore, last: ResumoPeriod | null, overall: ResumoPeriod | null): string {
  if (!last) {
    return `<h2 class="section-title">Resumo das avaliações</h2>
      <div class="comparison-empty">Esta é a primeira avaliação registrada — ainda não há histórico para comparar.</div>`;
  }
  const periods = overall ? [last, overall] : [last];
  const rows = resumoRows(core).filter((row) => periods.some((p) => row.delta(p) != null));

  const head = [
    '<th>Indicador</th>',
    overall ? headerWithDate('Primeira', overall.comparison.previousEvaluatedAt) : '',
    headerWithDate('Anterior', last.comparison.previousEvaluatedAt),
    headerWithDate('Atual', core.evaluatedAt),
    `<th class="num">Desde a avaliação anterior<div class="th-date">em ${periodDuration(last)}</div></th>`,
    overall ? `<th class="num">Desde a primeira<div class="th-date">em ${periodDuration(overall)}</div></th>` : '',
  ].join('');

  const body = rows
    .map(
      (row) => `<tr><td>${row.label}</td>${overall ? valueCell(valueBefore(row.current, row.delta(overall)), row.unit) : ''}${valueCell(
        valueBefore(row.current, row.delta(last)),
        row.unit,
      )}${valueCell(row.current, row.unit, true)}${deltaCell(row, last)}${overall ? deltaCell(row, overall) : ''}</tr>`,
    )
    .join('');

  const hasColoredRows = rows.some((row) => row.better);
  const legend = hasColoredRows
    ? '<span class="delta-legend"><span class="delta-good">Verde</span>: mudou para melhor · <span class="delta-bad">Vermelho</span>: mudou para pior</span>'
    : '';
  return `
    <h2 class="section-title">Resumo das avaliações${legend}</h2>
    ${resumoHighlights(rows, last)}
    <table class="data-table resumo-table">
      <thead><tr>${head}</tr></thead>
      <tbody>${body}</tbody>
    </table>`;
}

// --- 2. Composição corporal -------------------------------------------------

interface MetricRow {
  label: string;
  value: string;
  /** Só preenchido quando há regra de classificação conferida (ver evaluation-references.ts) — nunca inventado. */
  classification: string | null;
  /** Faixa de referência, mostrada sob o nome do indicador; ausente = sem faixa conferida. */
  reference?: string | null;
  /** De onde vem o número (bioimpedância, dobras, cálculo…). */
  source?: string | null;
}

type Audience = 'professional' | 'client';

/** Nome da origem do % de gordura — no relatório do cliente sem termos técnicos das dobras. */
function fatSourceLabel(source: string | null | undefined): string | null {
  if (source === 'bioimpedance') return 'BIA';
  if (source === 'skinfolds') return 'DC';
  if (source === 'manual') return 'INF';
  return null;
}

/** Siglas da origem de cada número (curtas para não alongar a página 1) e a legenda delas. */
const SOURCE_LEGEND: Record<Audience, Record<string, string>> = {
  professional: { BIA: 'bioimpedância', DC: 'dobras cutâneas', FM: 'fita métrica', CALC: 'calculado com o % de gordura e a massa óssea', INF: 'informado pelo profissional' },
  client: { BIA: 'bioimpedância', DC: 'avaliação física (medidas)', FM: 'fita métrica', CALC: 'calculado com o % de gordura e a massa óssea', INF: 'informado pelo profissional' },
};

function sourceLegend(rows: MetricRow[], audience: Audience): string {
  const used = [...new Set(rows.map((r) => r.source).filter((s): s is string => !!s))];
  if (!used.length) return '';
  const items = used.map((code) => `<b>${code}</b> = ${escapeHtml(SOURCE_LEGEND[audience][code] ?? code)}`).join(' · ');
  return `<div style="font-size:8.5px;color:#54635a;margin-top:3px;">Origem de cada resultado: ${items}.</div>`;
}

function metricTableHtml(rows: MetricRow[]): string {
  const body = rows
    .map((r) => {
      const reference = r.reference ? `<div style="font-size:9px;color:#8b988e;">Referência: ${escapeHtml(r.reference)}</div>` : '';
      const source = r.source
        ? ` <span style="font-size:7.5px;font-weight:700;color:#1f7a5c;border:1px solid #b9dcc9;border-radius:3px;padding:0 3px;">${escapeHtml(r.source)}</span>`
        : '';
      return `<tr><td>${escapeHtml(r.label)}${source}${reference}</td><td class="num">${r.value}</td><td class="eval">${r.classification ? escapeHtml(r.classification) : '—'}</td></tr>`;
    })
    .join('');
  return `<table class="metric-table"><thead><tr><th>Descrição</th><th class="num">Resultado</th><th class="eval">Avaliação</th></tr></thead><tbody>${body}</tbody></table>`;
}

/**
 * Duas tabelas lado a lado (Descrição/Resultado/Avaliação + Referência), como no
 * relatório de referência. Gordura corporal, massa muscular, água e massa óssea
 * ainda saem sem avaliação: as faixas delas não foram conferidas.
 */
function compositionTables(core: EvaluationReportCore, audience: Audience): string {
  const sex = core.biologicalSexForCalculation;
  const age = core.ageAtEvaluation;
  const derived = derivedOf(core);
  const composition = core.composition;

  const weight = assessWeight(core.weightKg, core.heightCm);
  const bmi = assessBmi(core.bmi, core.bmiClassification);
  const skeletal = assessSkeletalMusclePercent(derived.skeletalMusclePercent, sex, age);
  const visceral = assessVisceralFat(composition?.visceralFatLevel ?? null);
  const basal = assessBasalMetabolicRate(composition?.basalMetabolicRateKcal ?? null, core.bmrReference, sex, age, core.heightCm);
  const waistHip = assessWaistHipRatio(core.waistHipRatio, sex, age);

  const bio = 'BIA';
  const fromBio = (value: number | null | undefined) => (value != null ? bio : null);
  const muscleSource = (stored: number | null | undefined, derivedValue: number | null) =>
    stored != null ? bio : derivedValue != null ? 'CALC' : null;
  const left: MetricRow[] = [
    { label: 'Peso', value: num(core.weightKg, ' kg'), ...weight },
    {
      label: 'Músculo esquelético',
      value: percentAndKg(derived.skeletalMusclePercent, derived.skeletalMuscleMassKg),
      ...skeletal,
      source: muscleSource(composition?.skeletalMuscleMassKg, derived.skeletalMuscleMassKg),
    },
    {
      label: 'Massa muscular',
      value: percentAndKg(derived.musclePercent, derived.muscleMassKg),
      classification: null,
      source: muscleSource(composition?.muscleMassKg, derived.muscleMassKg),
    },
    { label: 'Água corporal', value: percentAndKg(composition?.bodyWaterPercent ?? null, derived.bodyWaterKg), classification: null, source: fromBio(composition?.bodyWaterPercent) },
    { label: 'Massa óssea', value: num(composition?.boneMassKg ?? null, ' kg'), classification: null, source: fromBio(composition?.boneMassKg) },
    {
      label: 'Idade corporal',
      value: num(composition?.bodyAgeYears ?? null, ' anos'),
      classification: bodyAgeDifference(composition?.bodyAgeYears ?? null, age),
      source: fromBio(composition?.bodyAgeYears),
    },
  ];
  const right: MetricRow[] = [
    { label: 'IMC', value: num(core.bmi, ' kg/m²'), ...bmi },
    {
      label: 'Gordura corporal',
      value: percentAndKg(core.bodyFatPercent, derived.fatMassKg),
      classification: null,
      source: core.bodyFatPercent != null ? fatSourceLabel(core.bodyFatPercentSource) : null,
    },
    { label: 'Gordura visceral', value: num(composition?.visceralFatLevel ?? null, ''), ...visceral, source: fromBio(composition?.visceralFatLevel) },
    { label: 'Metabolismo basal', value: num(composition?.basalMetabolicRateKcal ?? null, ' kcal'), ...basal, source: fromBio(composition?.basalMetabolicRateKcal) },
    { label: 'Relação cintura/quadril', value: num(core.waistHipRatio, ''), ...waistHip, source: core.waistHipRatio != null ? 'FM' : null },
  ];
  return `<h2 class="section-title">Composição corporal</h2><div class="composition-tables">${metricTableHtml(left)}${metricTableHtml(right)}</div>${sourceLegend([...left, ...right], audience)}`;
}

/** "Outros indicadores" da referência — só sinais vitais liberados pro profissional; só a pressão arterial tem classificação. */
function outrosIndicadoresTable(data: ProfessionalEvaluationReportData): string {
  const rows: MetricRow[] = [];
  if (data.bloodPressureSystolic != null || data.bloodPressureDiastolic != null) {
    rows.push({
      label: 'Pressão arterial',
      value: `${data.bloodPressureSystolic ?? '—'}/${data.bloodPressureDiastolic ?? '—'} mmHg`,
      ...assessBloodPressure(data.bloodPressureSystolic, data.bloodPressureDiastolic),
    });
  }
  if (data.heartRate != null) rows.push({ label: 'Frequência cardíaca', value: num(data.heartRate, ' bpm'), classification: null });
  if (data.glucose != null) rows.push({ label: 'Glicemia', value: num(data.glucose, ' mg/dL'), classification: null });
  if (!rows.length) return '';
  return `<h2 class="section-title">Outros indicadores</h2>${metricTableHtml(rows)}`;
}

const MEASUREMENT_LABELS: Record<keyof ReportMeasurements, string> = {
  chestCm: 'Tórax',
  waistCm: 'Cintura',
  abdomenCm: 'Abdômen',
  hipCm: 'Quadril',
  armRightCm: 'Braço dir.',
  armLeftCm: 'Braço esq.',
  forearmRightCm: 'Antebraço dir.',
  forearmLeftCm: 'Antebraço esq.',
  thighRightCm: 'Coxa dir.',
  thighLeftCm: 'Coxa esq.',
  calfRightCm: 'Panturrilha dir.',
  calfLeftCm: 'Panturrilha esq.',
  wristCm: 'Punho',
  femurBicondylarCm: 'Fêmur (bicondilar)',
};

/** Circunferências atuais, resumidas — mostradas na página 1 pras duas audiências; a evolução detalhada por grupo fica na página 3 (só profissional). */
function measurementsGrid(measurements: ReportMeasurements | null): string {
  if (!measurements) return '';
  const tiles = (Object.keys(MEASUREMENT_LABELS) as Array<keyof ReportMeasurements>)
    .filter((key) => measurements[key] != null)
    .map((key) => `<div class="tile"><div class="label">${MEASUREMENT_LABELS[key]}</div><div class="value">${num(measurements[key], ' cm')}</div></div>`)
    .join('');
  if (!tiles) return '';
  return `<h2 class="section-title">Circunferências</h2><div class="measure-grid">${tiles}</div>`;
}

// --- Página 1 (compartilhada: cabeçalho + identificação + resumo + composição) ---

function pageOne(
  kindLabel: string,
  core: EvaluationReportCore,
  generatedAt: string,
  protocolMethodLabel: string | null,
  last: ResumoPeriod | null,
  overall: ResumoPeriod | null,
  // No relatório profissional, as circunferências já aparecem com muito mais
  // detalhe (atual/anterior/variação) na página 3 — repeti-las aqui só
  // ocuparia espaço e ainda estourava a página 1. No relatório cliente, que
  // não tem página 3, esta é a única vez que elas aparecem.
  includeMeasurementsGrid: boolean,
  extraBody: string,
  audience: Audience,
): string {
  return `
  ${headerBlock(kindLabel, core.professionalName, generatedAt)}
  <h1 class="page-title">Avaliação / Controle Corporal</h1>
  ${identityGrid(core, protocolMethodLabel)}
  ${resumoSection(core, last, overall)}
  ${compositionTables(core, audience)}
  <div class="results-note">Estes resultados são um retrato desta avaliação. Use-os junto com o acompanhamento do seu nutricionista, do seu médico ou do profissional que cuida de você.</div>
  ${includeMeasurementsGrid ? measurementsGrid(core.measurements) : ''}
  ${extraBody}`;
}

// --- Página 2 — gráficos de evolução (só profissional) ---------------------

const CHART_GREEN = '#1f7a5c';
const CHART_AMBER = '#b5651d';

function muscleMassPercent(point: ReportSeriesPoint): number | null {
  if (point.muscleMassKg == null || point.weightKg == null || point.weightKg === 0) return null;
  return Math.round((point.muscleMassKg / point.weightKg) * 1000) / 10;
}

const PIE_GORDURA = '#d9a441';
const PIE_MAGRA = '#1f7a5c';
const PIE_MUSCULO = '#1f7a5c';
const PIE_OSSEA = '#8fc9a8';
const PIE_RESIDUAL = '#6fa8c9';

/** Pizza "bi-compartimental": massa gorda × massa magra (%), instantâneo da avaliação atual. */
function biCompartimentalPie(core: EvaluationReportCore): string {
  if (core.bodyFatPercent == null) {
    return `<div class="chart-card"><h3 class="chart-title">Composição corporal — Bi-compartimental</h3><div class="chart-empty">Sem % de gordura calculado nesta avaliação.</div></div>`;
  }
  const gordura = core.bodyFatPercent;
  const magra = Math.max(0, 100 - gordura);
  const svg = renderPieChartSvg([
    { label: 'Massa gorda', color: PIE_GORDURA, value: gordura },
    { label: 'Massa magra', color: PIE_MAGRA, value: magra },
  ]);
  return `<div class="chart-card"><h3 class="chart-title">Composição corporal — Bi-compartimental</h3>${svg}</div>`;
}

/** Pizza "tetra-compartimental": gordura, músculo esquelético, massa óssea e o restante (massa residual), como % do peso — tudo derivado de valores reais já registrados. */
function tetraCompartimentalPie(core: EvaluationReportCore): string {
  const weight = core.weightKg;
  const gordura = core.bodyFatPercent;
  if (weight == null || gordura == null) {
    return `<div class="chart-card"><h3 class="chart-title">Composição corporal — Tetra-compartimental</h3><div class="chart-empty">Sem dados suficientes para este gráfico.</div></div>`;
  }
  // Sem músculo esquelético ou massa óssea o "restante" não é massa residual —
  // engoliria o que falta (já saiu "residual 70%"). Sem os quatro, não desenha.
  const musculo = derivedOf(core).skeletalMusclePercent;
  const ossea = percentOf(core.composition?.boneMassKg ?? null, weight);
  if (musculo == null || ossea == null) {
    return `<div class="chart-card"><h3 class="chart-title">Composição corporal — Tetra-compartimental</h3><div class="chart-empty">Sem músculo esquelético e massa óssea registrados nesta avaliação.</div></div>`;
  }
  const residual = Math.max(0, 100 - gordura - musculo - ossea);
  const svg = renderPieChartSvg([
    { label: 'Massa gorda', color: PIE_GORDURA, value: gordura },
    { label: 'Músculo esq.', color: PIE_MUSCULO, value: musculo },
    { label: 'Massa óssea', color: PIE_OSSEA, value: ossea },
    { label: 'Massa residual (órgãos internos)', color: PIE_RESIDUAL, value: residual },
  ]);
  return `<div class="chart-card"><h3 class="chart-title">Composição corporal — Tetra-compartimental</h3>${svg}</div>`;
}

function percentOf(massKg: number | null, weightKg: number | null): number | null {
  if (massKg == null || weightKg == null || weightKg === 0) return null;
  return Math.round((massKg / weightKg) * 1000) / 10;
}

const DIFF_TABLE_MAX_ROWS = 6;

const DIFF_COLUMNS: Array<{ label: string; unit: string; better?: Better; pick: (p: ReportSeriesPoint) => number | null }> = [
  { label: 'Peso', unit: ' kg', pick: (p) => p.weightKg },
  { label: '% de gordura', unit: '%', better: 'down', pick: (p) => p.bodyFatPercent },
  { label: 'Massa gorda', unit: ' kg', better: 'down', pick: (p) => p.fatMassKg },
  { label: 'Massa magra', unit: ' kg', better: 'up', pick: (p) => p.leanMassKg },
  { label: 'Massa muscular', unit: ' kg', better: 'up', pick: (p) => p.muscleMassKg },
];

/** Tabela "de uma avaliação para outra": valor de cada avaliação e quanto mudou desde a anterior. */
function differenceTable(series: ReportSeriesPoint[]): string {
  if (series.length < 2) return '';
  const columns = DIFF_COLUMNS.filter((col) => series.filter((p) => col.pick(p) != null).length >= 2);
  if (!columns.length) return '';
  const start = Math.max(0, series.length - DIFF_TABLE_MAX_ROWS);
  const rows = series
    .slice(start)
    .map((point, offset) => {
      const index = start + offset;
      const previous = index > 0 ? series[index - 1] : null;
      const cells = columns
        .map((col) => {
          const value = col.pick(point);
          const before = previous ? col.pick(previous) : null;
          const delta = value != null && before != null ? round2(value - before) : null;
          const deltaHtml = delta == null ? '' : `<div class="diff-delta${deltaTone(delta, col.better)}">${signed(delta, col.unit)}</div>`;
          return `<td class="num">${value == null ? '—' : num(value, col.unit)}${deltaHtml}</td>`;
        })
        .join('');
      return `<tr><td>${formatDate(point.evaluatedAt)}</td>${cells}</tr>`;
    })
    .join('');
  const note = start > 0 ? ` (últimas ${DIFF_TABLE_MAX_ROWS} avaliações)` : '';
  return renderChartCard(
    'Diferença de uma avaliação para outra',
    `Valor de cada avaliação e, embaixo, quanto mudou desde a anterior${note}. Verde: melhorou · vermelho: piorou.`,
    `<table class="data-table diff-table"><thead><tr><th>Avaliação</th>${columns.map((c) => `<th class="num">${c.label}</th>`).join('')}</tr></thead><tbody>${rows}</tbody></table>`,
  );
}

function evolutionChartsPage(data: ProfessionalEvaluationReportData): string {
  const series = data.series;
  const labels = series.map((p) => formatShortDate(p.evaluatedAt));
  const labelled = { showValues: true, showDeltas: true };

  const weightChart = renderMetricChart('Peso corporal', labels, [{ label: 'Peso', unit: 'kg', color: CHART_GREEN, values: series.map((p) => p.weightKg) }], labelled);

  const percentChart = renderMetricChart(
    'Músculo e gordura em percentual',
    labels,
    [
      { label: '% Gordura corporal', unit: '%', color: CHART_AMBER, values: series.map((p) => p.bodyFatPercent), better: 'down' },
      { label: '% Massa muscular', unit: '%', color: CHART_GREEN, values: series.map(muscleMassPercent), better: 'up' },
    ],
    labelled,
  );

  const waterChart = renderMetricChart('Água corporal', labels, [{ label: 'Água corporal', unit: '%', color: CHART_GREEN, values: series.map((p) => p.bodyWaterPercent) }], labelled);

  const diff = differenceTable(series);

  return `
  <div class="page-break">
    <h1 class="page-title">Evolução gráfica</h1>
    <div class="chart-grid-page">
      <div class="full">${weightChart}</div>
      ${diff ? `<div class="full">${diff}</div>` : ''}
      ${biCompartimentalPie(data)}
      ${tetraCompartimentalPie(data)}
      ${percentChart}
      ${waterChart}
    </div>
  </div>`;
}

// --- Página 3 — evolução das medidas, da pressão e das dobras (só profissional) ---

const BAR_COLORS = ['#6fa8c9', '#8fc9a8', '#e0a458', '#5b7f9e'];

const SKINFOLD_SERIES: Array<{ key: keyof NonNullable<ReportSeriesPoint['skinfolds']>; label: string; color: string }> = [
  { key: 'chestMm', label: 'Tórax', color: '#8e9be6' },
  { key: 'axillaryMidMm', label: 'Axilar média', color: '#e58d8d' },
  { key: 'tricepsMm', label: 'Tríceps', color: '#9fcf7f' },
  { key: 'bicepsMm', label: 'Bíceps', color: '#f2cf86' },
  { key: 'subscapularMm', label: 'Subescapular', color: '#f0a07c' },
  { key: 'abdominalMm', label: 'Abdominal', color: '#f5e27a' },
  { key: 'suprailiacMm', label: 'Supra-ilíaca', color: '#5cc0d6' },
  { key: 'thighMm', label: 'Coxa', color: '#e5c040' },
  { key: 'calfMm', label: 'Panturrilha', color: '#c9a99a' },
];

const BODY_FAT_SOURCE_LABELS: Record<string, string> = {
  skinfolds: 'dobras cutâneas',
  bioimpedance: 'bioimpedância',
  manual: 'informado manualmente',
};

/** Rótulo da legenda com o valor da avaliação atual — o número fica no papel, não só a cor. */
function withCurrent(label: string, value: number | null | undefined, unit: string): string {
  return value == null ? label : `${label}: ${formatPlain(value)} ${unit}`;
}

/** Série de uma medida ao longo das avaliações (null onde ela não foi registrada). */
function measureSeries(series: ReportSeriesPoint[], key: keyof ReportMeasurements): Array<number | null> {
  return series.map((point) => point.measurements?.[key] ?? null);
}

function limbsChart(title: string, series: ReportSeriesPoint[], labels: string[], current: ReportMeasurements | null, keys: Array<keyof ReportMeasurements>): string {
  return renderChartCard(
    title,
    'Evolução das medidas em centímetros (cm)',
    renderBarChartSvg({
      labels,
      mode: 'stacked',
      series: keys.map((key, k) => ({ label: withCurrent(MEASUREMENT_LABELS[key], current?.[key], 'cm'), color: BAR_COLORS[k], values: measureSeries(series, key) })),
    }),
  );
}

/**
 * Página 3, no modelo do laudo de referência: idade corporal, tronco, membros
 * superiores e inferiores, pressão arterial e dobras — cada um como gráfico de
 * evolução — e, no fim, as fontes das faixas de referência do relatório.
 */
function evolutionMeasuresPage(data: ProfessionalEvaluationReportData): string {
  const series = data.series;
  const labels = series.map((p) => formatShortDate(p.evaluatedAt));

  const age = renderChartCard(
    'Idade corporal',
    'Idade avaliada conforme a composição corporal',
    renderBarChartSvg({
      labels,
      mode: 'grouped',
      series: [
        { label: 'Idade real', color: CHART_AMBER, values: series.map((p) => p.ageAtEvaluation) },
        { label: 'Idade corporal', color: '#6fa8c9', values: series.map((p) => p.bodyAgeYears) },
      ],
    }),
  );

  const trunkKeys: Array<keyof ReportMeasurements> = ['chestCm', 'waistCm', 'abdomenCm', 'hipCm'];
  const trunkSeries = trunkKeys.map((key, k) => ({
    label: withCurrent(MEASUREMENT_LABELS[key], data.measurements?.[key], 'cm'),
    unit: 'cm',
    color: BAR_COLORS[k],
    values: measureSeries(series, key),
  }));
  const trunk = renderChartCard(
    'Medidas do tronco',
    'Evolução das medidas em centímetros (cm)',
    renderLineChartSvg({ labels, series: trunkSeries }).replace(/ \(cm\)<\/span>/g, '</span>'),
  );

  const upper = limbsChart('Membros superiores', series, labels, data.measurements, ['armLeftCm', 'armRightCm', 'forearmLeftCm', 'forearmRightCm']);
  const lower = limbsChart('Membros inferiores', series, labels, data.measurements, ['thighLeftCm', 'thighRightCm', 'calfLeftCm', 'calfRightCm']);

  const pressure = renderChartCard(
    'Pressão arterial',
    'Evolução da pressão arterial (mmHg)',
    renderLineChartSvg({
      labels,
      series: [
        { label: withCurrent('Sistólica', data.bloodPressureSystolic, 'mmHg'), unit: 'mmHg', color: '#6fa8c9', values: series.map((p) => p.bloodPressureSystolic ?? null) },
        { label: withCurrent('Diastólica', data.bloodPressureDiastolic, 'mmHg'), unit: 'mmHg', color: CHART_AMBER, values: series.map((p) => p.bloodPressureDiastolic ?? null) },
      ],
      referenceLines: [
        { value: 120, label: 'Sistólica até 120', color: '#c0504d' },
        { value: 80, label: 'Diastólica até 80', color: '#c0504d' },
      ],
    }).replace(/ \(mmHg\)<\/span>/g, '</span>'),
  );

  const protocolNote = `<div class="chart-subtitle" style="margin:6px 0 0;">Protocolo: ${escapeHtml(data.protocolLabel ?? 'não informado')} · Fonte do %gordura: ${escapeHtml(
    BODY_FAT_SOURCE_LABELS[data.bodyFatPercentSource ?? ''] ?? data.bodyFatPercentSource ?? '—',
  )}</div>`;
  const skinfolds = renderChartCard(
    'Dobras cutâneas',
    'Evolução das dobras cutâneas em milímetros (mm)',
    renderBarChartSvg({
      labels,
      mode: 'stacked',
      showTotals: true,
      series: SKINFOLD_SERIES.map((site) => ({
        label: withCurrent(site.label, data.skinfolds?.[site.key], 'mm'),
        color: site.color,
        values: series.map((p) => p.skinfolds?.[site.key] ?? null),
      })),
    }) + protocolNote,
  );

  return `
  <div class="page-break">
    <h1 class="page-title">Evolução das medidas</h1>
    <div class="chart-grid-page">
      ${age}
      ${trunk}
      ${upper}
      ${lower}
      ${pressure}
      ${skinfolds}
    </div>
    ${sourcesNote(data.protocolReference)}
  </div>`;
}

/** De onde vêm as faixas de referência e as contas usadas no relatório. */
function sourcesNote(protocolReference?: string | null): string {
  const skinfoldSource = escapeHtml(protocolReference ?? 'Jackson & Pollock (7 dobras) com a equação de Siri');
  return `<div class="sources-note">Fontes: peso de referência e IMC — Organização Mundial da Saúde; % de gordura por dobras — ${skinfoldSource};
    massa residual — Würch; músculo esquelético e gordura visceral — tabelas Omron Healthcare; metabolismo basal — fórmula escolhida na avaliação (Harris-Benedict ou Mifflin-St. Jeor) nos pesos de referência;
    relação cintura/quadril — Bray &amp; Gray (1988), por sexo e idade; pressão arterial — Diretriz Brasileira de Hipertensão Arterial.</div>`;
}

// --- Página 4 — fotos (só profissional) -------------------------------------

const PHOTO_ANGLE_LABELS: Record<string, string> = {
  front: 'Frente',
  side_right: 'Lado direito',
  back: 'Costas',
  side_left: 'Lado esquerdo',
};

function photosPage(data: ProfessionalEvaluationReportData): string {
  if (!data.photos.length) {
    // Sem fotos: nenhuma página é gerada (evita página em branco).
    return '';
  }
  const cols = Math.min(data.photos.length, 4);
  const figures = data.photos
    .map((p) => `<figure><img src="${p.dataUri}"><figcaption>${escapeHtml(PHOTO_ANGLE_LABELS[p.angle] ?? p.angle)}</figcaption></figure>`)
    .join('');
  return `
  <div class="page-break">
    <h1 class="page-title">Fotos</h1>
    <div class="photos-grid cols-${cols}">${figures}</div>
  </div>`;
}

// --- Composição final --------------------------------------------------------

function buildResumoPeriod(
  comparison: ProfessionalEvaluationReportData['comparison'],
  currentMeasurements: ReportMeasurements | null,
  previousMeasurements: ReportMeasurements | null,
  currentEvaluatedAt: string,
): ResumoPeriod | null {
  if (!comparison) return null;
  return {
    label: '',
    comparison,
    measurementsDelta: {
      trunkCm: sumDelta(previousMeasurements ?? {}, currentMeasurements ?? {}, TRUNK_KEYS),
      limbsCm: sumDelta(previousMeasurements ?? {}, currentMeasurements ?? {}, LIMB_KEYS),
    },
    currentEvaluatedAt,
  };
}

export function renderProfessionalReportHtml(data: ProfessionalEvaluationReportData): string {
  const last = buildResumoPeriod(data.comparison, data.measurements, data.previous?.measurements ?? null, data.evaluatedAt);
  const overall = buildResumoPeriod(data.overallComparison, data.measurements, data.first?.measurements ?? null, data.evaluatedAt);

  const page1Extra = outrosIndicadoresTable(data);
  const page1 = pageOne('Relatório profissional — uso interno', data, data.generatedAt, data.protocolLabel, last, overall, false, page1Extra, 'professional');
  const bioimpedancePages = data.bioimpedanceAnalysis ? renderBioimpedancePages(data.bioimpedanceAnalysis, formatDate(data.evaluatedAt)) : '';

  const notesBlock = data.notes ? `<h2 class="section-title">Notas internas</h2><div class="notes-box">${escapeHtml(data.notes)}</div>` : '';

  return `<!DOCTYPE html>
<html lang="pt-BR">
<head><meta charset="utf-8"><style>${REPORT_CSS}</style></head>
<body>
  ${page1}
  ${notesBlock}
  ${bioimpedancePages}
  ${evolutionChartsPage(data)}
  ${evolutionMeasuresPage(data)}
  ${photosPage(data)}
</body>
</html>`;
}

export function renderClientReportHtml(data: ClientEvaluationReportData): string {
  const last = buildResumoPeriod(data.comparison, data.measurements, null, data.evaluatedAt);
  const page1 = pageOne('Relatório de avaliação', data, data.generatedAt, null, last, null, true, '', 'client');
  const bioimpedancePage = data.bioimpedanceAnalysis ? renderBioimpedancePages(data.bioimpedanceAnalysis, formatDate(data.evaluatedAt)) : '';
  return `<!DOCTYPE html>
<html lang="pt-BR">
<head><meta charset="utf-8"><style>${REPORT_CSS}</style></head>
<body>
  ${page1}
  ${bioimpedancePage}
</body>
</html>`;
}
