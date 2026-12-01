import { BadRequestException } from '@nestjs/common';
import { assertExerciseMediaFile, cleanFileName, detectExerciseMediaType, MAX_EXERCISE_MEDIA_UPLOAD_BYTES } from './exercise-media-upload';

const bytes = (...parts: Array<string | number[]>) => Buffer.concat(parts.map((p) => (typeof p === 'string' ? Buffer.from(p, 'latin1') : Buffer.from(p))));

describe('detectExerciseMediaType — pelo conteúdo, nunca pelo nome', () => {
  it('reconhece GIF, PNG, JPG e WebP', () => {
    expect(detectExerciseMediaType(bytes('GIF89a', [1, 2, 3]))).toBe('image/gif');
    expect(detectExerciseMediaType(bytes('GIF87a', [1]))).toBe('image/gif');
    expect(detectExerciseMediaType(bytes([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]))).toBe('image/png');
    expect(detectExerciseMediaType(bytes([0xff, 0xd8, 0xff, 0xe0]))).toBe('image/jpeg');
    expect(detectExerciseMediaType(bytes('RIFF', [0, 0, 0, 0], 'WEBPVP8 '))).toBe('image/webp');
  });

  it('recusa o resto (texto, PDF, vídeo, arquivo curto)', () => {
    expect(detectExerciseMediaType(bytes('<svg xmlns="http://www.w3.org/2000/svg"/>'))).toBeNull();
    expect(detectExerciseMediaType(bytes('%PDF-1.7'))).toBeNull();
    expect(detectExerciseMediaType(bytes('RIFF', [0, 0, 0, 0], 'AVI '))).toBeNull();
    expect(detectExerciseMediaType(bytes('GIF'))).toBeNull();
  });
});

describe('assertExerciseMediaFile', () => {
  it('sem arquivo, vazio, grande demais ou de outro tipo: erro em português', () => {
    expect(() => assertExerciseMediaFile(undefined)).toThrow(new BadRequestException('Nenhum arquivo enviado.'));
    expect(() => assertExerciseMediaFile({ buffer: Buffer.alloc(0), size: 0 })).toThrow('Nenhum arquivo enviado.');
    expect(() => assertExerciseMediaFile({ buffer: bytes('GIF89a'), size: MAX_EXERCISE_MEDIA_UPLOAD_BYTES + 1 })).toThrow('limite é 15 MB');
    expect(() => assertExerciseMediaFile({ buffer: bytes('oi'), size: 2 })).toThrow('Envie um GIF ou uma imagem PNG, JPG ou WebP.');
    expect(assertExerciseMediaFile({ buffer: bytes('GIF89a', [0]), size: 7 })).toBe('image/gif');
  });
});

describe('cleanFileName', () => {
  it('tira caminho e caracteres de controle e limita o tamanho', () => {
    expect(cleanFileName(String.raw`C:\Users\fulano\rosca.gif`)).toBe('rosca.gif');
    expect(cleanFileName('../../a\u0000b.gif')).toBe('ab.gif');
    expect(cleanFileName(undefined)).toBe('arquivo');
    expect(cleanFileName('x'.repeat(300))).toHaveLength(120);
  });
});
