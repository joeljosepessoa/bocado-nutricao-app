import type { EvolutionPoint } from '../types/api';

export interface MetricDescriptor {
  key: string;
  label: string;
  unit: string;
  accessor: (point: EvolutionPoint) => number | null;
  /** Para onde a mudança é boa (verde) ou ruim (vermelho). Sem valor: depende do objetivo, fica neutra. */
  better?: 'up' | 'down';
}

export const PRIMARY_METRICS: MetricDescriptor[] = [
  { key: 'weightKg', label: 'Peso', unit: 'kg', accessor: (p) => p.weightKg },
  { key: 'bmi', label: 'IMC', unit: '', accessor: (p) => p.bmi },
  { key: 'bodyFatPercent', label: '% de gordura', unit: '%', accessor: (p) => p.bodyFatPercent, better: 'down' },
  { key: 'fatMassKg', label: 'Massa gorda', unit: 'kg', accessor: (p) => p.fatMassKg, better: 'down' },
  { key: 'leanMassKg', label: 'Massa magra', unit: 'kg', accessor: (p) => p.leanMassKg, better: 'up' },
  { key: 'skinfoldSumMm', label: 'Soma de dobras', unit: 'mm', accessor: (p) => p.skinfoldSumMm, better: 'down' },
];

export const MEASUREMENT_METRICS: MetricDescriptor[] = [
  { key: 'waistCm', label: 'Cintura', unit: 'cm', accessor: (p) => p.measurements?.waistCm ?? null, better: 'down' },
  { key: 'abdomenCm', label: 'Abdômen', unit: 'cm', accessor: (p) => p.measurements?.abdomenCm ?? null, better: 'down' },
  { key: 'hipCm', label: 'Quadril', unit: 'cm', accessor: (p) => p.measurements?.hipCm ?? null },
  { key: 'chestCm', label: 'Tórax', unit: 'cm', accessor: (p) => p.measurements?.chestCm ?? null },
  { key: 'armRightCm', label: 'Braço direito', unit: 'cm', accessor: (p) => p.measurements?.armRightCm ?? null },
  { key: 'thighRightCm', label: 'Coxa direita', unit: 'cm', accessor: (p) => p.measurements?.thighRightCm ?? null },
];

export const COMPOSITION_METRICS: MetricDescriptor[] = [
  { key: 'muscleMassKg', label: 'Massa muscular', unit: 'kg', accessor: (p) => p.bioimpedance?.muscleMassKg ?? null, better: 'up' },
  { key: 'bodyWaterPercent', label: 'Água corporal', unit: '%', accessor: (p) => p.bioimpedance?.bodyWaterPercent ?? null },
  { key: 'visceralFatLevel', label: 'Gordura visceral', unit: '', accessor: (p) => p.bioimpedance?.visceralFatLevel ?? null, better: 'down' },
  { key: 'basalMetabolicRateKcal', label: 'Metabolismo basal', unit: 'kcal', accessor: (p) => p.bioimpedance?.basalMetabolicRateKcal ?? null },
];

export const ALL_METRICS = [...PRIMARY_METRICS, ...MEASUREMENT_METRICS, ...COMPOSITION_METRICS];

export function findMetric(key: string): MetricDescriptor {
  const metric = ALL_METRICS.find((m) => m.key === key);
  if (!metric) throw new Error(`Métrica desconhecida: ${key}`);
  return metric;
}

export interface ChartPoint {
  timestamp: number;
  value: number;
  evaluationId: string;
  dateLabel: string;
}

/** Mesma filosofia da Fase 8 (mobile): omite pontos sem a métrica, nunca interpola. */
export function toChartPoints(points: EvolutionPoint[], metric: MetricDescriptor): ChartPoint[] {
  const result: ChartPoint[] = [];
  for (const point of points) {
    const value = metric.accessor(point);
    if (value == null) continue;
    const date = new Date(point.evaluatedAt);
    result.push({
      timestamp: date.getTime(),
      value,
      evaluationId: point.id,
      dateLabel: date.toLocaleDateString('pt-BR'),
    });
  }
  return result.sort((a, b) => a.timestamp - b.timestamp);
}

export interface EvolutionStep {
  fromLabel: string;
  toLabel: string;
  /** "01/09 → 28/10" (com o ano quando muda de ano). */
  label: string;
  value: number;
  /** Diferença para a avaliação anterior. */
  delta: number;
  deltaPercent: number | null;
  /** Diferença desde a primeira avaliação com este dado. */
  totalDelta: number;
  totalDeltaPercent: number | null;
}

const round = (value: number, digits: number) => Math.round(value * 10 ** digits) / 10 ** digits;
const percentOf = (delta: number, base: number) => (base === 0 ? null : round((delta / base) * 100, 1));

function shortDate(timestamp: number, withYear: boolean): string {
  return new Date(timestamp).toLocaleDateString('pt-BR', withYear ? { day: '2-digit', month: '2-digit', year: '2-digit' } : { day: '2-digit', month: '2-digit' });
}

/** Uma linha por avaliação a partir da segunda: quanto mudou desde a anterior e desde a primeira. */
export function toSteps(chartPoints: ChartPoint[]): EvolutionStep[] {
  if (chartPoints.length < 2) return [];
  const first = chartPoints[0];
  const years = new Set(chartPoints.map((p) => new Date(p.timestamp).getFullYear()));
  const withYear = years.size > 1;
  return chartPoints.slice(1).map((point, index) => {
    const previous = chartPoints[index];
    const delta = round(point.value - previous.value, 2);
    const totalDelta = round(point.value - first.value, 2);
    return {
      fromLabel: previous.dateLabel,
      toLabel: point.dateLabel,
      label: `${shortDate(previous.timestamp, withYear)} → ${shortDate(point.timestamp, withYear)}`,
      value: point.value,
      delta,
      deltaPercent: percentOf(delta, previous.value),
      totalDelta,
      totalDeltaPercent: percentOf(totalDelta, first.value),
    };
  });
}

export type ChangeTone = 'good' | 'bad' | 'neutral';

export function changeTone(delta: number, metric: MetricDescriptor): ChangeTone {
  if (!metric.better || delta === 0) return 'neutral';
  return (metric.better === 'down') === delta < 0 ? 'good' : 'bad';
}

/** "93,95" — vírgula decimal, até 2 casas. */
export function formatMetricValue(value: number): string {
  return value.toLocaleString('pt-BR', { maximumFractionDigits: 2 });
}

/** "−4,2 kg", "+1,5%", "0 cm". */
export function formatMetricDelta(delta: number, unit: string): string {
  const sign = delta > 0 ? '+' : delta < 0 ? '−' : '';
  const suffix = !unit ? '' : unit === '%' ? '%' : ` ${unit}`;
  return `${sign}${formatMetricValue(Math.abs(delta))}${suffix}`;
}
