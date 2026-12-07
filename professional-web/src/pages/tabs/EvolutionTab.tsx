import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useParams } from 'react-router-dom';
import { Bar, BarChart, CartesianGrid, Cell, LabelList, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import * as api from '../../api/endpoints';
import {
  ALL_METRICS,
  changeTone,
  findMetric,
  formatMetricDelta,
  formatMetricValue,
  toChartPoints,
  toSteps,
  type ChangeTone,
  type MetricDescriptor,
} from '../../evolution/metricCatalog';
import { Card } from '../../components/Card';
import { EmptyState } from '../../components/EmptyState';
import { formatNumber } from '../../lib/format';

const TONE_COLOR: Record<ChangeTone, string> = {
  good: 'var(--color-success)',
  bad: 'var(--color-danger)',
  neutral: 'var(--color-primary)',
};

/** Eixo ajustado aos valores (em vez de começar no zero), para a diferença entre avaliações aparecer. */
function yDomain(values: number[]): [number, number] {
  const min = Math.min(...values);
  const max = Math.max(...values);
  const pad = Math.max((max - min) * 0.35, Math.abs(max) * 0.02, 0.5);
  return [Math.floor(min - pad), Math.ceil(max + pad)];
}

/** Barras sempre a partir do zero, com folga para o rótulo acima (subiu) ou abaixo (desceu). */
function deltaDomain(deltas: number[]): [number, number] {
  const top = Math.max(0, ...deltas);
  const bottom = Math.min(0, ...deltas);
  const pad = Math.max((top - bottom) * 0.25, 0.1);
  return [bottom < 0 ? bottom - pad : 0, top > 0 ? top + pad : 0];
}

interface BarLabelProps {
  x?: number | string;
  y?: number | string;
  width?: number | string;
  height?: number | string;
  value?: number | string;
}

function unitSuffix(unit: string): string {
  return !unit ? '' : unit === '%' ? '%' : ` ${unit}`;
}

function DeltaText({ delta, percent, metric }: { delta: number; percent: number | null; metric: MetricDescriptor }) {
  return (
    <span style={{ color: TONE_COLOR[changeTone(delta, metric)], fontWeight: 700 }}>
      {formatMetricDelta(delta, metric.unit)}
      {percent != null && metric.unit !== '%' ? <span style={{ fontWeight: 500 }}> ({formatMetricDelta(percent, '%')})</span> : null}
    </span>
  );
}

export function EvolutionTab() {
  const { clientId } = useParams<{ clientId: string }>();
  const [metricKey, setMetricKey] = useState('weightKg');

  const { data: points, isLoading } = useQuery({
    queryKey: ['evolution', clientId],
    queryFn: () => api.getEvolutionSeries(clientId!),
    enabled: !!clientId,
  });

  const availableMetrics = useMemo(
    () => (points ? ALL_METRICS.filter((m) => points.some((p) => m.accessor(p) != null)) : []),
    [points],
  );
  const selectedMetric = availableMetrics.some((m) => m.key === metricKey) ? findMetric(metricKey) : availableMetrics[0];
  const chartData = useMemo(
    () => (points && selectedMetric ? toChartPoints(points, selectedMetric) : []),
    [points, selectedMetric],
  );
  const steps = useMemo(() => toSteps(chartData), [chartData]);

  if (isLoading) {
    return <EmptyState title="Carregando evolução…" />;
  }
  if (!points || points.length === 0) {
    return <EmptyState title="Nenhuma avaliação registrada ainda" description="O gráfico de evolução aparece a partir da primeira avaliação." />;
  }

  const current = points[points.length - 1];

  return (
    <>
      <h2 style={{ fontSize: 17, margin: 0 }}>Evolução</h2>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 12 }}>
        <Card>
          <div style={{ fontSize: 11, color: 'var(--color-text-secondary)' }}>Peso atual</div>
          <div style={{ fontSize: 22, fontWeight: 700, color: 'var(--color-primary-dark)' }}>{formatNumber(current.weightKg, ' kg')}</div>
        </Card>
        <Card>
          <div style={{ fontSize: 11, color: 'var(--color-text-secondary)' }}>% de gordura atual</div>
          <div style={{ fontSize: 22, fontWeight: 700, color: 'var(--color-primary-dark)' }}>{formatNumber(current.bodyFatPercent, '%')}</div>
        </Card>
        <Card>
          <div style={{ fontSize: 11, color: 'var(--color-text-secondary)' }}>Massa magra atual</div>
          <div style={{ fontSize: 22, fontWeight: 700, color: 'var(--color-primary-dark)' }}>{formatNumber(current.leanMassKg, ' kg')}</div>
        </Card>
      </div>

      {points.length < 2 ? (
        <EmptyState title="Só há uma avaliação" description="O gráfico e a comparação aparecem a partir da segunda avaliação." />
      ) : (
        <Card>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 12 }}>
            {availableMetrics.map((m) => (
              <button
                key={m.key}
                onClick={() => setMetricKey(m.key)}
                style={{
                  padding: '6px 12px',
                  borderRadius: 999,
                  border: '1px solid var(--color-border)',
                  background: selectedMetric?.key === m.key ? 'var(--color-primary)' : 'var(--color-surface)',
                  color: selectedMetric?.key === m.key ? '#fff' : 'var(--color-text-secondary)',
                  fontSize: 12.5,
                  fontWeight: 600,
                  cursor: 'pointer',
                }}
              >
                {m.label}
              </button>
            ))}
          </div>

          {chartData.length < 2 || !selectedMetric ? (
            <EmptyState title="Poucos pontos para este indicador" description="São necessárias ao menos duas avaliações com este dado." />
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
              <div
                style={{
                  display: 'flex',
                  flexWrap: 'wrap',
                  alignItems: 'baseline',
                  gap: '4px 12px',
                  padding: '10px 14px',
                  borderRadius: 10,
                  background: 'var(--color-bg)',
                  fontSize: 13.5,
                }}
              >
                <span style={{ color: 'var(--color-text-secondary)' }}>
                  {selectedMetric.label}: {formatMetricValue(chartData[0].value)}
                  {unitSuffix(selectedMetric.unit)} em {chartData[0].dateLabel} → {formatMetricValue(chartData[chartData.length - 1].value)}
                  {unitSuffix(selectedMetric.unit)} em {chartData[chartData.length - 1].dateLabel}
                </span>
                <span>
                  Total:{' '}
                  <DeltaText delta={steps[steps.length - 1].totalDelta} percent={steps[steps.length - 1].totalDeltaPercent} metric={selectedMetric} />
                </span>
              </div>

              <ResponsiveContainer width="100%" height={280}>
                <LineChart data={chartData} margin={{ top: 24, right: 24, left: 4, bottom: 4 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--color-border)" />
                  <XAxis dataKey="dateLabel" tick={{ fontSize: 11 }} padding={{ left: 24, right: 24 }} />
                  <YAxis tick={{ fontSize: 11 }} unit={selectedMetric.unit} domain={yDomain(chartData.map((p) => p.value))} width={56} />
                  <Tooltip formatter={(value) => [`${formatMetricValue(Number(value))}${unitSuffix(selectedMetric.unit)}`, selectedMetric.label]} />
                  <Line type="monotone" dataKey="value" stroke="var(--color-primary)" strokeWidth={2.5} dot={{ r: 4 }} isAnimationActive={false}>
                    <LabelList dataKey="value" position="top" offset={10} fontSize={12} fontWeight={700} fill="var(--color-text)" formatter={(v: number) => formatMetricValue(v)} />
                  </Line>
                </LineChart>
              </ResponsiveContainer>

              <div>
                <h3 style={{ fontSize: 14, margin: '0 0 4px' }}>Diferença de uma avaliação para outra</h3>
                {selectedMetric.better ? (
                  <div style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>Verde: mudou para melhor · Vermelho: mudou para pior</div>
                ) : null}
                <ResponsiveContainer width="100%" height={220}>
                  <BarChart data={steps} margin={{ top: 24, right: 24, left: 60, bottom: 8 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="var(--color-border)" vertical={false} />
                    <XAxis dataKey="label" tick={{ fontSize: 11 }} axisLine={false} tickLine={false} orientation="bottom" />
                    <YAxis hide domain={deltaDomain(steps.map((st) => st.delta))} />
                    <ReferenceLine y={0} stroke="var(--color-text-secondary)" />
                    <Tooltip
                      cursor={{ fill: 'var(--color-primary-light)' }}
                      formatter={(value) => [formatMetricDelta(Number(value), selectedMetric.unit), 'Diferença']}
                    />
                    <Bar dataKey="delta" maxBarSize={64} radius={[4, 4, 4, 4]} isAnimationActive={false}>
                      {steps.map((step) => (
                        <Cell key={step.toLabel + step.label} fill={TONE_COLOR[changeTone(step.delta, selectedMetric)]} />
                      ))}
                      <LabelList
                        dataKey="delta"
                        content={(props: BarLabelProps) => {
                          const x = Number(props.x ?? 0);
                          const y = Number(props.y ?? 0);
                          const width = Number(props.width ?? 0);
                          const height = Number(props.height ?? 0);
                          const value = Number(props.value ?? 0);
                          const top = Math.min(y, y + height);
                          const bottom = Math.max(y, y + height);
                          return (
                            <text
                              x={x + width / 2}
                              y={value < 0 ? bottom + 16 : top - 6}
                              textAnchor="middle"
                              fontSize={12}
                              fontWeight={700}
                              fill="var(--color-text)"
                            >
                              {formatMetricDelta(value, selectedMetric.unit)}
                            </text>
                          );
                        }}
                      />
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>

              <div style={{ overflowX: 'auto' }}>
                <table aria-label={`Diferenças de ${selectedMetric.label}`} style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13, fontVariantNumeric: 'tabular-nums' }}>
                  <thead>
                    <tr style={{ color: 'var(--color-text-secondary)', textAlign: 'left' }}>
                      <th style={{ padding: '6px 8px', fontWeight: 600 }}>Avaliação</th>
                      <th style={{ padding: '6px 8px', fontWeight: 600 }}>{selectedMetric.label}</th>
                      <th style={{ padding: '6px 8px', fontWeight: 600 }}>Diferença da anterior</th>
                      <th style={{ padding: '6px 8px', fontWeight: 600 }}>Desde a primeira</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr style={{ borderTop: '1px solid var(--color-border)' }}>
                      <td style={{ padding: '6px 8px' }}>{chartData[0].dateLabel}</td>
                      <td style={{ padding: '6px 8px', fontWeight: 600 }}>
                        {formatMetricValue(chartData[0].value)}
                        {unitSuffix(selectedMetric.unit)}
                      </td>
                      <td style={{ padding: '6px 8px', color: 'var(--color-text-secondary)' }}>primeira</td>
                      <td style={{ padding: '6px 8px', color: 'var(--color-text-secondary)' }}>—</td>
                    </tr>
                    {steps.map((step) => (
                      <tr key={step.toLabel + step.label} style={{ borderTop: '1px solid var(--color-border)' }}>
                        <td style={{ padding: '6px 8px' }}>{step.toLabel}</td>
                        <td style={{ padding: '6px 8px', fontWeight: 600 }}>
                          {formatMetricValue(step.value)}
                          {unitSuffix(selectedMetric.unit)}
                        </td>
                        <td style={{ padding: '6px 8px' }}>
                          <DeltaText delta={step.delta} percent={step.deltaPercent} metric={selectedMetric} />
                        </td>
                        <td style={{ padding: '6px 8px' }}>
                          <DeltaText delta={step.totalDelta} percent={step.totalDeltaPercent} metric={selectedMetric} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

        </Card>
      )}
    </>
  );
}
