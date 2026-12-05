import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Outlet, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as api from '../../../api/endpoints';
import type { ClientDetail } from '../../../types/api';
import { EvaluationsTab } from '../EvaluationsTab';

vi.mock('../../../api/endpoints', () => ({
  listEvaluations: vi.fn(),
  compareEvaluations: vi.fn(),
  deleteEvaluation: vi.fn(),
}));

const client = { id: 'c1', user: { email: 'paciente@teste.com', fullName: 'Paciente Teste' } } as ClientDetail;
const item = (id: string, evaluatedAt: string, weightKg: number) => ({
  id,
  evaluatedAt,
  weightKg,
  createdAt: evaluatedAt,
  calculatedMetrics: { bmi: 25, bodyFatPercent: 20, bodyFatPercentSource: 'skinfolds' },
});

function renderTab() {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={['/clients/c1/evaluations']}>
        <Routes>
          <Route path="/clients/:clientId" element={<Outlet context={{ client }} />}>
            <Route path="evaluations" element={<EvaluationsTab />} />
            <Route path="evaluations/:id" element={<div>Detalhe aberto</div>} />
          </Route>
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('Avaliação física — excluir avaliação', () => {
  let items: ReturnType<typeof item>[];

  beforeEach(() => {
    items = [item('e2', '2026-12-05T12:00:00Z', 102.7), item('e1', '2026-12-03T12:00:00Z', 83.4)];
    vi.mocked(api.listEvaluations).mockReset().mockImplementation(async () => ({ items: [...items], total: items.length, page: 1, pageSize: 20 }) as never);
    vi.mocked(api.deleteEvaluation).mockReset().mockImplementation(async (_c, id) => {
      items = items.filter((i) => i.id !== id);
    });
  });

  it('pede confirmação com data e paciente e some da lista depois de excluir', async () => {
    renderTab();
    const button = await screen.findByRole('button', { name: 'Excluir avaliação de 03/12/2026' });
    await userEvent.click(button);

    // O clique no botão não abre a avaliação.
    expect(screen.queryByText('Detalhe aberto')).not.toBeInTheDocument();
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveTextContent('03/12/2026 de Paciente Teste');
    expect(dialog).toHaveTextContent('Não dá para desfazer');

    await userEvent.click(within(dialog).getByRole('button', { name: 'Excluir avaliação' }));
    expect(api.deleteEvaluation).toHaveBeenCalledWith('c1', 'e1');
    await waitFor(() => expect(screen.queryByText('83.4 kg')).not.toBeInTheDocument());
    expect(screen.getByText('102.7 kg')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('cancelar não exclui nada; erro do servidor aparece', async () => {
    renderTab();
    await userEvent.click(await screen.findByRole('button', { name: 'Excluir avaliação de 05/12/2026' }));
    await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancelar' }));
    expect(api.deleteEvaluation).not.toHaveBeenCalled();

    vi.mocked(api.deleteEvaluation).mockRejectedValueOnce(new Error('falhou'));
    await userEvent.click(screen.getByRole('button', { name: 'Excluir avaliação de 05/12/2026' }));
    await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Excluir avaliação' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Não foi possível excluir a avaliação.');
    expect(screen.getByText('102.7 kg')).toBeInTheDocument();
  });
});
