import { BadRequestException } from '@nestjs/common';

/** GIF/imagem enviado pelo profissional para um exercício dele: o GIF da biblioteca tem até ~7 MB. */
export const MAX_EXERCISE_MEDIA_UPLOAD_BYTES = 15 * 1024 * 1024;

/** Limites do multipart (mesma linha das fotos): um arquivo, nenhum outro campo. */
export const EXERCISE_MEDIA_UPLOAD_LIMITS = {
  fileSize: MAX_EXERCISE_MEDIA_UPLOAD_BYTES,
  files: 1,
  fields: 0,
  parts: 1,
  fieldNameSize: 16,
  fieldNestingDepth: 0,
  fieldArrayIndexLimit: 0,
};

export type ExerciseMediaContentType = 'image/gif' | 'image/png' | 'image/jpeg' | 'image/webp';

/**
 * Tipo pelo CONTEÚDO (assinatura do arquivo), nunca pelo nome ou pelo tipo
 * informado pelo navegador — um arquivo renomeado para .gif não passa.
 */
export function detectExerciseMediaType(buffer: Buffer): ExerciseMediaContentType | null {
  const ascii = (start: number, end: number) => buffer.subarray(start, end).toString('latin1');
  if (buffer.length >= 6 && (ascii(0, 6) === 'GIF87a' || ascii(0, 6) === 'GIF89a')) return 'image/gif';
  if (buffer.length >= 8 && buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'image/jpeg';
  if (buffer.length >= 12 && ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return 'image/webp';
  return null;
}

export function assertExerciseMediaFile(file: { buffer: Buffer; size: number } | undefined): ExerciseMediaContentType {
  if (!file || file.size === 0) throw new BadRequestException('Nenhum arquivo enviado.');
  if (file.size > MAX_EXERCISE_MEDIA_UPLOAD_BYTES) throw new BadRequestException('Arquivo grande demais: o limite é 15 MB.');
  const type = detectExerciseMediaType(file.buffer);
  if (!type) throw new BadRequestException('Envie um GIF ou uma imagem PNG, JPG ou WebP.');
  return type;
}

/** Nome original só para referência (informativo): sem caminho, sem caractere de controle, curto. */
export function cleanFileName(name: string | undefined): string {
  const base = (name ?? '').split(/[\\/]/).pop() ?? '';
  return base.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 120) || 'arquivo';
}
