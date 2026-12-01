import { useRef, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import * as api from '../api/endpoints';
import { Button } from '../components/Button';
import { apiErrorMessage } from '../dietEditor/draftEdit';

export const MAX_OWN_GIF_BYTES = 15 * 1024 * 1024;
const ACCEPTED = ['image/gif', 'image/png', 'image/jpeg', 'image/webp'];

/** Conferência rápida no navegador (o servidor confere de novo, pelo conteúdo do arquivo). */
export function ownGifProblem(file: File): string | null {
  if (!ACCEPTED.includes(file.type)) return 'Escolha um GIF ou uma imagem PNG, JPG ou WebP.';
  if (file.size > MAX_OWN_GIF_BYTES) return 'Arquivo grande demais: o limite é 15 MB.';
  return null;
}

/**
 * "Enviar GIF do computador": o GIF (ou imagem) escolhido passa a ser a demonstração do exercício particular,
 * no painel e no app do paciente. Substitui o GIF anterior.
 */
export function OwnGifUpload({ exerciseId, onUploaded, label = 'Enviar GIF do computador' }: { exerciseId: string; onUploaded: (gifUrl: string, fileName: string) => void; label?: string }) {
  const input = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(null);
  const upload = useMutation({
    mutationFn: (file: File) => api.uploadExerciseGif(exerciseId, file),
    onSuccess: (result, file) => {
      setError(null);
      onUploaded(result.gifUrl, file.name);
    },
    onError: (err) => setError(apiErrorMessage(err, 'Não foi possível enviar o arquivo.')),
  });

  const choose = (file: File | undefined) => {
    if (input.current) input.current.value = '';
    if (!file) return;
    const problem = ownGifProblem(file);
    if (problem) {
      setError(problem);
      return;
    }
    upload.mutate(file);
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      <input
        ref={input}
        type="file"
        accept={ACCEPTED.join(',')}
        aria-label="Arquivo do GIF ou da imagem"
        style={{ display: 'none' }}
        onChange={(e) => choose(e.target.files?.[0])}
      />
      <div>
        <Button type="button" size="small" variant="secondary" onClick={() => input.current?.click()} loading={upload.isPending}>
          {upload.isPending ? 'Enviando…' : label}
        </Button>
      </div>
      <span style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>GIF animado ou imagem PNG, JPG ou WebP, até 15 MB.</span>
      {error ? (
        <div role="alert" style={{ color: 'var(--color-danger)', fontSize: 13 }}>
          {error}
        </div>
      ) : null}
    </div>
  );
}
