import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { PrismaClient } from '@prisma/client';
import { AppModule } from '../src/app.module';
import { StorageService } from '../src/storage/storage.service';
import { createClient, registerProfessional } from './helpers';

const prisma = new PrismaClient();

const JPEG = Buffer.from(
  '/9j/4AAQSkZJRgABAQEAYABgAAD/2wBDAAMCAgICAgMCAgIDAwMDBAYEBAQEBAgGBgUGCQgKCgkICQkKDA8MCgsOCwkJDRENDg8QEBEQCgwSExIQEw8QEBD/2wBDAQMDAwQDBAgEBAgQCwkLEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBD/wAARCAABAAEDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAj/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFQEBAQAAAAAAAAAAAAAAAAAAAAX/xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oADAMBAAIRAxEAPwCdABmX/9k=',
  'base64',
);

// Excluir avaliação (ex.: feita no paciente errado): some com tudo o que pertence a ela.
describe('Excluir avaliação física (e2e)', () => {
  let app: INestApplication;
  let storage: StorageService;
  const http = () => request(app.getHttpServer());

  beforeAll(async () => {
    const moduleRef: TestingModule = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    await app.init();
    storage = app.get(StorageService);
  }, 30_000);

  afterAll(async () => {
    await app.close();
    await prisma.$disconnect();
  });

  it('exclui a avaliação com medidas, dobras, balança, fotos e relatórios; outro profissional não consegue', async () => {
    const professional = await registerProfessional(app);
    const auth = { Authorization: `Bearer ${professional.accessToken}` };
    const { client } = await createClient(app, professional.accessToken);

    const keep = await http().post(`/clients/${client.id}/evaluations`).set(auth).send({ heightCm: 170, weightKg: 70 }).expect(201);
    const wrong = await http()
      .post(`/clients/${client.id}/evaluations`)
      .set(auth)
      .send({
        heightCm: 178,
        weightKg: 80,
        biologicalSexForCalculation: 'male',
        measurements: { waistCm: 85 },
        skinfolds: { tricepsMm: 9 },
      })
      .expect(201);
    const id = wrong.body.id as string;

    await http()
      .post(`/clients/${client.id}/evaluations/${id}/scale-readings`)
      .set(auth)
      .send({
        status: 'confirmed',
        driverId: 'mock-scale-v1',
        deviceIdentifier: 'AA:BB:CC:DD:EE:FF',
        protocolVersion: '1.0',
        recordedAt: new Date().toISOString(),
        idempotencyKey: `del-${Date.now()}-${Math.random()}`,
        rawPayload: { bytesBase64: 'AQIDBA==' },
        normalized: { weightKg: 80, bodyFatPercent: 18 },
      })
      .expect(201);
    await http()
      .post(`/clients/${client.id}/evaluations/${id}/photos`)
      .set(auth)
      .field('angle', 'front')
      .attach('file', JPEG, { filename: 'foto.jpg', contentType: 'image/jpeg' })
      .expect(201);
    const photo = await prisma.bodyPhoto.findFirstOrThrow({ where: { evaluationId: id } });
    const pdf = await storage.save(Buffer.from('%PDF-1.4 teste'), 'application/pdf');
    await prisma.report.create({
      data: {
        evaluationId: id,
        clientId: client.id,
        professionalId: professional.user.id,
        audience: 'client',
        status: 'ready',
        templateVersion: 1,
        storageKey: pdf.storageKey,
        sizeBytes: pdf.sizeBytes,
      },
    });

    // Outro profissional (ou paciente errado na URL) não acha a avaliação.
    const other = await registerProfessional(app);
    await http().delete(`/clients/${client.id}/evaluations/${id}`).set({ Authorization: `Bearer ${other.accessToken}` }).expect(404);
    const { client: otherClient } = await createClient(app, professional.accessToken);
    await http().delete(`/clients/${otherClient.id}/evaluations/${id}`).set(auth).expect(404);

    await http().delete(`/clients/${client.id}/evaluations/${id}`).set(auth).expect(204);

    const where = { evaluationId: id };
    expect(await prisma.physicalEvaluation.count({ where: { id } })).toBe(0);
    expect(
      await Promise.all([
        prisma.measurements.count({ where }),
        prisma.skinfolds.count({ where }),
        prisma.bioimpedance.count({ where }),
        prisma.calculatedMetrics.count({ where }),
        prisma.bodyPhoto.count({ where }),
        prisma.report.count({ where }),
        prisma.scaleReading.count({ where }),
      ]),
    ).toEqual([0, 0, 0, 0, 0, 0, 0]);
    await expect(storage.read(photo.storageKey)).rejects.toThrow();
    await expect(storage.read(pdf.storageKey)).rejects.toThrow();

    // A outra avaliação continua; a excluída não aparece mais e não pode ser excluída de novo.
    const list = await http().get(`/clients/${client.id}/evaluations`).set(auth).expect(200);
    expect(list.body.items.map((i: { id: string }) => i.id)).toEqual([keep.body.id]);
    await http().get(`/clients/${client.id}/evaluations/${id}`).set(auth).expect(404);
    await http().delete(`/clients/${client.id}/evaluations/${id}`).set(auth).expect(404);
  });
});
