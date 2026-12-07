import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as api from '../../../api/endpoints';
import type { EvolutionPoint } from '../../../types/api';
import { EvolutionTab } from '../EvolutionTab';

vi.mock('../../../api/endpoints', () => ({ getEvolutionSeries: vi.fn() }));

// O jsdom não tem ResizeObserver (usado pelo gráfico); os gráficos não desenham aqui, a tabela sim.
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;

const point = (id: string, evaluatedAt: string, weightKg: number, bodyFatPercent: number): EvolutionPoint =>
  ({
    id,
    evaluatedAt,
    releasedToClientAt: null,
    weightKg,
    bmi: null,
    bmiClassification: null,
    bodyFatPercent,
    bodyFatPercentSource: null,
    fatMassKg: null,
    leanMassKg: null,
    measurements: null,
    skinfoldSumMm: null,
    protocolCode: null,
    protocolVersion: null,
    bioimpedance: null,
  }) as EvolutionPoint;

function renderTab() {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={['/clients/c1/evolution']}>
        <Routes>
          <Route path="/clients/:clientId/evolution" element={<EvolutionTab />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('Evolução — diferença entre avaliações', () => {
  beforeEach(() => {
    vi.mocked(api.getEvolutionSeries).mockReset().mockResolvedValue([
      point('a', '2026-09-01T12:00:00Z', 100.5, 20),
      point('b', '2026-10-28T12:00:00Z', 96.3, 17.5),
      point('c', '2026-12-07T12:00:00Z', 93.95, 15.7),
    ]);
  });

  it('mostra quanto mudou de uma avaliação para a outra e o total', async () => {
    renderTab();
    const table = await screen.findByRole('table', { name: 'Diferenças de Peso' });
    const rows = within(table).getAllByRole('row');
    expect(rows).toHaveLength(4);
    expect(rows[1]).toHaveTextContent('01/09/2026100,5 kgprimeira');
    expect(rows[2]).toHaveTextContent('28/10/202696,3 kg−4,2 kg (−4,2%)−4,2 kg (−4,2%)');
    expect(rows[3]).toHaveTextContent('07/12/202693,95 kg−2,35 kg (−2,4%)−6,55 kg (−6,5%)');
    expect(screen.getByText('Diferença de uma avaliação para outra')).toBeInTheDocument();
  });

  it('troca de indicador e pinta de verde quando a gordura cai', async () => {
    renderTab();
    await userEvent.click(await screen.findByRole('button', { name: '% de gordura' }));
    const table = screen.getByRole('table', { name: 'Diferenças de % de gordura' });
    const cell = within(table).getAllByText('−2,5%')[0];
    expect(cell).toHaveStyle({ color: 'var(--color-success)' });
    expect(screen.getByText(/Verde: mudou para melhor/)).toBeInTheDocument();
  });
});
