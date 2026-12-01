import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { createHash } from 'crypto';
import request from 'supertest';
import { PrismaClient } from '@prisma/client';
import { AppModule } from '../src/app.module';
import { SYSTEM_PROFESSIONAL_EMAIL } from '../src/reference-data/import-reference-data';
import { StorageService } from '../src/storage/storage.service';
import { createClient, createExercise, login, registerProfessional } from './helpers';

const prisma = new PrismaClient();

// GIF de 1×1 (válido) e PNG de 1×1: o tipo é conferido pelo conteúdo.
const GIF = Buffer.from('R0lGODlhAQABAIAAAP///wAAACH5BAEAAAAALAAAAAABAAEAAAICRAEAOw==', 'base64');
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');
const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');

// GIF próprio: o profissional envia um GIF/imagem para um exercício particular dele.
describe('Envio de GIF próprio do exercício (e2e)', () => {
  let app: INestApplication;
  let storage: StorageService;
  const http = () => request(app.getHttpServer());

  beforeAll(async () => {
    const moduleRef: TestingModule = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    await app.init();
    storage = app.get(StorageService);
  });

  afterAll(async () => {
    await app.close();
    await prisma.$disconnect();
  });

  it('envia, aparece na biblioteca e para o paciente, troca, desfaz e apaga o arquivo antigo', async () => {
    const professional = await registerProfessional(app);
    const auth = { Authorization: `Bearer ${professional.accessToken}` };
    const tag = `Up${Date.now().toString(36)}`;
    const own = await createExercise(app, professional.accessToken, { name: `${tag} Rosca no crossover com dois cabos`, scope: 'private' });

    // Só GIF/imagem de verdade; outro profissional não mexe; exercício da biblioteca não aceita envio.
    await http().post(`/exercises/${own.id}/gif/upload`).set(auth).attach('file', Buffer.from('não é imagem'), 'falso.gif').expect(400);
    await http().post(`/exercises/${own.id}/gif/upload`).set(auth).expect(400);
    const other = await registerProfessional(app);
    await http().post(`/exercises/${own.id}/gif/upload`).set({ Authorization: `Bearer ${other.accessToken}` }).attach('file', GIF, 'rosca.gif').expect(404);
    const system = await prisma.user.findUniqueOrThrow({ where: { email: SYSTEM_PROFESSIONAL_EMAIL } });
    const official = await prisma.exercise.create({
      data: { name: `${tag} Oficial`, type: 'strength', scope: 'global', approvedAt: new Date(), createdByProfessionalId: system.id },
    });
    await http().post(`/exercises/${official.id}/gif/upload`).set(auth).attach('file', GIF, 'rosca.gif').expect(404);

    const sent = await http().post(`/exercises/${own.id}/gif/upload`).set(auth).attach('file', GIF, 'rosca-bilateral.gif').expect(200);
    expect(sent.body).toEqual({ id: own.id, gifUrl: `/exercise-media/${sha(GIF)}` });
    const [media] = await prisma.exerciseMedia.findMany({ where: { exerciseId: own.id } });
    expect(media).toMatchObject({ contentType: 'image/gif', sha256: sha(GIF), curationStatus: 'approved', isPrimary: true, sourceFileName: 'envio:rosca-bilateral.gif' });

    // Biblioteca e detalhe mostram o caminho da nossa API; a rota entrega o arquivo com o tipo certo.
    const library = await http().get('/exercises/library').query({ search: tag }).set(auth).expect(200);
    expect(library.body.items.find((i: { id: string }) => i.id === own.id).gifUrl).toBe(`/exercise-media/${sha(GIF)}`);
    const file = await http().get(`/exercise-media/${sha(GIF)}`).set(auth).buffer(true).parse((res, cb) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => cb(null, Buffer.concat(chunks)));
    }).expect(200);
    expect(file.headers['content-type']).toBe('image/gif');
    expect(Buffer.compare(file.body as Buffer, GIF)).toBe(0);
    // Sai da aba "Sem GIF".
    const withoutGif = await http().get('/exercises/without-gif').set(auth).expect(200);
    expect(withoutGif.body.items.some((i: { id: string }) => i.id === own.id)).toBe(false);

    // O paciente vê o GIF no treino publicado.
    const { client, temporaryPassword } = await createClient(app, professional.accessToken);
    const workout = await http()
      .post(`/clients/${client.id}/workouts/from-proposal`)
      .set(auth)
      .send({ days: [{ name: 'Treino A', exercises: [{ exerciseId: own.id, sets: [{ reps: 12 }] }] }] })
      .expect(201);
    await http().post(`/clients/${client.id}/workouts/${workout.body.id}/versions/${workout.body.currentVersion.id}/publish`).set(auth).expect(200);
    const session = await login(app, client.user.email, temporaryPassword);
    const clientAuth = { Authorization: `Bearer ${session.accessToken}` };
    const current = await http().get('/client/workout').set(clientAuth).expect(200);
    expect(JSON.stringify(current.body)).toContain(`/exercise-media/${sha(GIF)}`);
    await http().get(`/exercise-media/${sha(GIF)}`).set(clientAuth).expect(200);

    // Trocar por uma imagem PNG: o GIF anterior sai do registro e do armazenamento.
    await http().post(`/exercises/${own.id}/gif/upload`).set(auth).attach('file', PNG, 'foto.png').expect(200);
    const afterSwap = await prisma.exerciseMedia.findMany({ where: { exerciseId: own.id } });
    expect(afterSwap).toEqual([expect.objectContaining({ contentType: 'image/png', sha256: sha(PNG), isPrimary: true })]);
    await expect(storage.read(media.storageKey)).rejects.toThrow();
    await http().get(`/exercise-media/${sha(PNG)}`).set(auth).expect('Content-Type', 'image/png').expect(200);

    // Desfazer tira o envio e apaga o arquivo; o exercício volta para "Sem GIF".
    await http().delete(`/exercises/${own.id}/gif`).set(auth).expect(204);
    expect(await prisma.exerciseMedia.count({ where: { exerciseId: own.id } })).toBe(0);
    await expect(storage.read(afterSwap[0].storageKey)).rejects.toThrow();
    await http().delete(`/exercises/${own.id}/gif`).set(auth).expect(404);
    const back = await http().get('/exercises/without-gif').set(auth).expect(200);
    expect(back.body.items.some((i: { id: string }) => i.id === own.id)).toBe(true);
  });
});
