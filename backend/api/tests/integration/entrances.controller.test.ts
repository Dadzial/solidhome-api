import { describe, it, expect, beforeEach } from 'vitest';
import express from 'express';
import request from 'supertest';
import EntrancesController from '../../lib/controllers/entrances.controller';
import EntrancesService, {
  DEFAULT_ENTRANCES,
} from '../../lib/modules/services/entrances/entrances.service';
import EntrancesHistoryService from '../../lib/modules/services/entrances/entrances-history.service';
import EntrancesScheduleService from '../../lib/modules/services/entrances/entrances-schedule.service';
import HardwareStatusService from '../../lib/modules/services/hardware/hardware-status.service';
import { createTestUser } from '../helpers/auth.helper';
import { seedDefaultEntrances } from '../helpers/entrances.helper';
import EntranceModel from '../../lib/modules/schemas/entrances/entrances.schema';
import EntranceScheduleModel from '../../lib/modules/schemas/entrances/entrances-schedule.schema';
import { Types } from 'mongoose';

describe('EntrancesController (Integration)', () => {
  let app: express.Application;
  let entrancesService: EntrancesService;
  let entrancesHistoryService: EntrancesHistoryService;
  let entrancesScheduleService: EntrancesScheduleService;
  let entrancesController: EntrancesController;
  let authToken: string;

  beforeEach(async () => {
    await seedDefaultEntrances();

    app = express();
    app.use(express.json());

    entrancesHistoryService = new EntrancesHistoryService();
    entrancesScheduleService = new EntrancesScheduleService();
    entrancesService = new EntrancesService(entrancesHistoryService);

    entrancesController = new EntrancesController(
      entrancesService,
      entrancesHistoryService,
      entrancesScheduleService,
    );

    app.use('/', entrancesController.router);

    const testUser = await createTestUser();
    authToken = testUser.token;
  });

  describe('GET /api/entrances/status/app', () => {
    it('should return 200 and list of entrance objects for authenticated client application', async () => {
      const res = await request(app)
        .get('/api/entrances/status/app')
        .set('Authorization', `Bearer ${authToken}`);

      expect(res.status).toBe(200);
      expect(Array.isArray(res.body)).toBe(true);
      expect(res.body.length).toBe(DEFAULT_ENTRANCES.length);
      expect(res.body[0]).toHaveProperty('name', 'garage_gate');
      expect(res.body[0]).toHaveProperty('state', 0);
    });

    it('should return 401 Unauthorized when request lacks token', async () => {
      const res = await request(app).get('/api/entrances/status/app');
      expect(res.status).toBe(401);
    });
  });

  describe('POST /api/entrances/update', () => {
    it('should update entrance state and return updated entrance object', async () => {
      const res = await request(app)
        .post('/api/entrances/update')
        .set('Authorization', `Bearer ${authToken}`)
        .send({
          name: 'garage_gate',
          state: 1,
        });

      expect(res.status).toBe(200);
      expect(res.body.name).toBe('garage_gate');
      expect(res.body.state).toBe(1);

      const inDb = await EntranceModel.findOne({ name: 'garage_gate' });
      expect(inDb!.state).toBe(1);
    });

    it('should return 400 when body fails validation (invalid state)', async () => {
      const res = await request(app)
        .post('/api/entrances/update')
        .set('Authorization', `Bearer ${authToken}`)
        .send({
          name: 'garage_gate',
          state: 2,
        });

      expect(res.status).toBe(400);
    });

    it('should return 400 when entrance does not exist', async () => {
      const res = await request(app)
        .post('/api/entrances/update')
        .set('Authorization', `Bearer ${authToken}`)
        .send({
          name: 'non_existent_gate',
          state: 1,
        });

      expect(res.status).toBe(400);
    });

    it('should return 503 when hardware board is offline', async () => {
      const offlineApp = express();
      offlineApp.use(express.json());
      const offlineBoard = { isBoardOnline: false } as unknown as HardwareStatusService;
      const guardedService = new EntrancesService(
        entrancesHistoryService,
        undefined,
        undefined,
        offlineBoard,
      );
      const guardedController = new EntrancesController(
        guardedService,
        entrancesHistoryService,
        entrancesScheduleService,
      );
      offlineApp.use('/', guardedController.router);

      const res = await request(offlineApp)
        .post('/api/entrances/update')
        .set('Authorization', `Bearer ${authToken}`)
        .send({
          name: 'garage_gate',
          state: 1,
        });

      expect(res.status).toBe(503);
    });

    it('should return 401 Unauthorized when request lacks token', async () => {
      const res = await request(app).post('/api/entrances/update').send({
        name: 'garage_gate',
        state: 1,
      });

      expect(res.status).toBe(401);
    });
  });

  describe('GET /api/entrances/history & DELETE /api/entrances/history/reset', () => {
    it('should return entrance history entries and allow resetting them', async () => {
      await entrancesHistoryService.addHistoryEntry('garage_gate', 1);
      await entrancesHistoryService.addHistoryEntry('garage_gate', 0);

      const historyRes = await request(app)
        .get('/api/entrances/history?limit=1')
        .set('Authorization', `Bearer ${authToken}`);

      expect(historyRes.status).toBe(200);
      expect(historyRes.body.length).toBe(1);

      const resetRes = await request(app)
        .delete('/api/entrances/history/reset')
        .set('Authorization', `Bearer ${authToken}`);

      expect(resetRes.status).toBe(200);
      expect(resetRes.body.deletedCount).toBe(2);
    });

    it('should return 401 Unauthorized when requests lack token', async () => {
      const getRes = await request(app).get('/api/entrances/history');
      expect(getRes.status).toBe(401);

      const delRes = await request(app).delete('/api/entrances/history/reset');
      expect(delRes.status).toBe(401);
    });
  });

  describe('Schedule rules endpoints (/api/entrances/rules)', () => {
    it('should create, list, toggle and delete a schedule rule', async () => {
      const createRes = await request(app)
        .post('/api/entrances/rules')
        .set('Authorization', `Bearer ${authToken}`)
        .send({
          name: 'Otwarcie rano',
          days: [0, 1, 2, 3, 4],
          startTime: '07:00',
          endTime: '07:30',
          entrances: ['garage_gate'],
        });

      expect(createRes.status).toBe(201);
      expect(createRes.body.name).toBe('Otwarcie rano');
      const ruleId = createRes.body._id;

      const listRes = await request(app)
        .get('/api/entrances/rules')
        .set('Authorization', `Bearer ${authToken}`);

      expect(listRes.status).toBe(200);
      expect(listRes.body.length).toBe(1);

      const toggleRes = await request(app)
        .put(`/api/entrances/rules/${ruleId}`)
        .set('Authorization', `Bearer ${authToken}`)
        .send({ active: false });

      expect(toggleRes.status).toBe(200);
      expect(toggleRes.body.active).toBe(false);

      const deleteRes = await request(app)
        .delete(`/api/entrances/rules/${ruleId}`)
        .set('Authorization', `Bearer ${authToken}`);

      expect(deleteRes.status).toBe(200);

      const inDb = await EntranceScheduleModel.findById(ruleId);
      expect(inDb).toBeNull();
    });

    it('should return 400 on invalid rule body or invalid ObjectId and 404 when rule not found', async () => {
      const badCreate = await request(app)
        .post('/api/entrances/rules')
        .set('Authorization', `Bearer ${authToken}`)
        .send({ name: '' });
      expect(badCreate.status).toBe(400);

      const badIdPut = await request(app)
        .put('/api/entrances/rules/not-an-id')
        .set('Authorization', `Bearer ${authToken}`)
        .send({ active: true });
      expect(badIdPut.status).toBe(400);

      const missingId = new Types.ObjectId().toString();
      const notFoundPut = await request(app)
        .put(`/api/entrances/rules/${missingId}`)
        .set('Authorization', `Bearer ${authToken}`)
        .send({ active: true });
      expect(notFoundPut.status).toBe(404);

      const notFoundDelete = await request(app)
        .delete(`/api/entrances/rules/${missingId}`)
        .set('Authorization', `Bearer ${authToken}`);
      expect(notFoundDelete.status).toBe(404);
    });
  });
});
