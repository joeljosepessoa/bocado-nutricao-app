import { describe, expect, it } from 'vitest';
import { changeTone, findMetric, formatMetricDelta, toChartPoints, toSteps } from '../metricCatalog';
import type { EvolutionPoint } from '../../types/api';

function makePoint(overrides: Partial<EvolutionPoint>): EvolutionPoint {
  return {
    id: 'e',
    evaluatedAt: '2026-01-01T00:00:00Z',
    releasedToClientAt: null,
    weightKg: null,
    bmi: null,
    bmiClassification: null,
    bodyFatPercent: null,
    bodyFatPercentSource: null,
    fatMassKg: null,
    leanMassKg: null,
    measurements: null,
    skinfoldSumMm: null,
    protocolCode: null,
    protocolVersion: null,
    bioimpedance: null,
    ...overrides,
  };
}

describe('toChartPoints', () => {
  it('ordena por tempo real e omite pontos sem a métrica', () => {
    const points = [
      makePoint({ id: 'b', evaluatedAt: '2026-03-01T00:00:00Z', weightKg: 78 }),
      makePoint({ id: 'a', evaluatedAt: '2026-01-01T00:00:00Z', weightKg: 82 }),
      makePoint({ id: 'c', evaluatedAt: '2026-02-01T00:00:00Z', weightKg: null }),
    ];
    const chartPoints = toChartPoints(points, findMetric('weightKg'));
    expect(chartPoints.map((p) => p.evaluationId)).toEqual(['a', 'b']);
    expect(chartPoints[0].value).toBe(82);
  });

  it('lê métricas de circunferências e composição', () => {
    const points = [
      makePoint({
        measurements: {
          chestCm: null, waistCm: 85, abdomenCm: null, hipCm: null,
          armRightCm: null, armLeftCm: null, forearmRightCm: null, forearmLeftCm: null,
          thighRightCm: null, thighLeftCm: null, calfRightCm: null, calfLeftCm: null,
          wristCm: null, femurBicondylarCm: null,
        },
        bioimpedance: {
          origin: 'manual', equipment: null, recordedAt: '2026-01-01', weightKg: null, bodyFatPercent: null,
          fatMassKg: null, leanMassKg: null, skeletalMuscleMassKg: null, muscleMassKg: 32,
          bodyWaterPercent: null, visceralFatLevel: null, basalMetabolicRateKcal: null,
          bodyAgeYears: null, boneMassKg: null,
        },
      }),
    ];
    expect(toChartPoints(points, findMetric('waistCm'))[0].value).toBe(85);
    expect(toChartPoints(points, findMetric('muscleMassKg'))[0].value).toBe(32);
  });
});

describe('toSteps / changeTone / formatMetricDelta', () => {
  const points = [
    makePoint({ id: 'a', evaluatedAt: '2026-09-01T12:00:00Z', weightKg: 100.5, bodyFatPercent: 20 }),
    makePoint({ id: 'b', evaluatedAt: '2026-10-28T12:00:00Z', weightKg: 96.3, bodyFatPercent: 17.5 }),
    makePoint({ id: 'c', evaluatedAt: '2026-12-07T12:00:00Z', weightKg: 93.95, bodyFatPercent: 15.7 }),
  ];

  it('calcula a diferença para a anterior e desde a primeira, sem erro de arredondamento', () => {
    const steps = toSteps(toChartPoints(points, findMetric('weightKg')));
    expect(steps).toHaveLength(2);
    expect(steps[0]).toMatchObject({ label: '01/09 → 28/10', value: 96.3, delta: -4.2, totalDelta: -4.2, deltaPercent: -4.2 });
    expect(steps[1]).toMatchObject({ label: '28/10 → 07/12', delta: -2.35, totalDelta: -6.55, totalDeltaPercent: -6.5 });
  });

  it('mostra o ano no rótulo quando as avaliações são de anos diferentes', () => {
    const steps = toSteps(
      toChartPoints(
        [makePoint({ id: 'a', evaluatedAt: '2025-12-10T12:00:00Z', weightKg: 80 }), makePoint({ id: 'b', evaluatedAt: '2026-01-20T12:00:00Z', weightKg: 79 })],
        findMetric('weightKg'),
      ),
    );
    expect(steps[0].label).toBe('10/12/25 → 20/01/26');
  });

  it('sem avaliação suficiente não há diferença', () => {
    expect(toSteps(toChartPoints(points.slice(0, 1), findMetric('weightKg')))).toEqual([]);
  });

  it('verde/vermelho só onde a direção boa é clara', () => {
    expect(changeTone(-2.5, findMetric('bodyFatPercent'))).toBe('good');
    expect(changeTone(1, findMetric('bodyFatPercent'))).toBe('bad');
    expect(changeTone(1, findMetric('leanMassKg'))).toBe('good');
    expect(changeTone(-4.2, findMetric('weightKg'))).toBe('neutral');
    expect(changeTone(0, findMetric('waistCm'))).toBe('neutral');
  });

  it('formata com sinal, vírgula e unidade', () => {
    expect(formatMetricDelta(-4.2, 'kg')).toBe('−4,2 kg');
    expect(formatMetricDelta(1.5, '%')).toBe('+1,5%');
    expect(formatMetricDelta(0, 'cm')).toBe('0 cm');
    expect(formatMetricDelta(-1, '')).toBe('−1');
  });
});
