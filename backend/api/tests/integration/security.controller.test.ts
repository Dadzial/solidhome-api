import { describe, it, expect, beforeEach } from 'vitest';
import express from 'express';
import request from 'supertest';
import SecurityController from '../../lib/controllers/security.controller';
import SecurityService, {
  DEFAULT_SECURITY_SENSORS,
} from '../../lib/modules/services/security/security.service';
import SecurityHistoryService from '../../lib/modules/services/security/security-history.service';
import SecurityScheduleService from '../../lib/modules/services/security/security-schedule.service';
import { createTestUser } from '../helpers/auth.helper';
import { seedDefaultSecuritySensors } from '../helpers/security.helper';
import SecurityModel from '../../lib/modules/schemas/security/security.schema';

describe('SecurityController (Integration)', () => {
  let app: express.Application;
  let securityService: SecurityService;
  let securityHistoryService: SecurityHistoryService;
  let securityScheduleService: SecurityScheduleService;
  let securityController: SecurityController;
  let authToken: string;

  beforeEach(async () => {
    await seedDefaultSecuritySensors();

    app = express();
    app.use(express.json());

    securityHistoryService = new SecurityHistoryService();
    securityScheduleService = new SecurityScheduleService();
    securityService = new SecurityService(securityHistoryService);

    securityController = new SecurityController(
      securityService,
      securityHistoryService,
      securityScheduleService,
    );

    app.use('/', securityController.router);

    const testUser = await createTestUser();
    authToken = testUser.token;
  });

  describe('GET /api/security/status/app', () => {
    it('should return 200 and list of security sensors for authenticated user', async () => {
      const res = await request(app)
        .get('/api/security/status/app')
        .set('Authorization', `Bearer ${authToken}`);

      expect(res.status).toBe(200);
      expect(Array.isArray(res.body)).toBe(true);
      expect(res.body.length).toBe(DEFAULT_SECURITY_SENSORS.length);
      expect(res.body[0]).toHaveProperty('name', 'motion_sensor');
      expect(res.body[0]).toHaveProperty('state', 0);
    });

    it('should return 401 without token', async () => {
      const res = await request(app).get('/api/security/status/app');
      expect(res.status).toBe(401);
    });
  });

  describe('POST /api/security/update', () => {
    it('should update sensor state and return updated document', async () => {
      const res = await request(app)
        .post('/api/security/update')
        .set('Authorization', `Bearer ${authToken}`)
        .send({ name: 'motion_sensor', state: 1 });

      expect(res.status).toBe(200);
      expect(res.body.name).toBe('motion_sensor');
      expect(res.body.state).toBe(1);

      const inDb = await SecurityModel.findOne({ name: 'motion_sensor' });
      expect(inDb!.state).toBe(1);
    });

    it('should return 400 on invalid payload', async () => {
      const res = await request(app)
        .post('/api/security/update')
        .set('Authorization', `Bearer ${authToken}`)
        .send({ name: 'motion_sensor', state: 2 });

      expect(res.status).toBe(400);
    });
  });

  describe('GET /api/security/history & DELETE /api/security/history/reset', () => {
    it('should return history and reset it on DELETE', async () => {
      await securityHistoryService.addHistoryEntry('motion_sensor', 1);

      const getRes = await request(app)
        .get('/api/security/history?limit=20')
        .set('Authorization', `Bearer ${authToken}`);
      expect(getRes.status).toBe(200);
      expect(getRes.body).toHaveLength(1);

      const delRes = await request(app)
        .delete('/api/security/history/reset')
        .set('Authorization', `Bearer ${authToken}`);
      expect(delRes.status).toBe(200);
      expect(delRes.body.deletedCount).toBe(1);
    });
  });

  describe('Security Rules CRUD (/api/security/rules)', () => {
    it('should create, list, toggle, and delete a security schedule rule', async () => {
      const createRes = await request(app)
        .post('/api/security/rules')
        .set('Authorization', `Bearer ${authToken}`)
        .send({
          name: 'Ochrona nocna',
          days: [0, 1, 2, 3, 4, 5, 6],
          startTime: '23:00',
          endTime: '06:00',
          sensors: ['motion_sensor'],
        });

      expect(createRes.status).toBe(201);
      const ruleId = createRes.body._id;

      const listRes = await request(app)
        .get('/api/security/rules')
        .set('Authorization', `Bearer ${authToken}`);
      expect(listRes.status).toBe(200);
      expect(listRes.body).toHaveLength(1);

      const putRes = await request(app)
        .put(`/api/security/rules/${ruleId}`)
        .set('Authorization', `Bearer ${authToken}`)
        .send({ active: false });
      expect(putRes.status).toBe(200);
      expect(putRes.body.active).toBe(false);

      const delRes = await request(app)
        .delete(`/api/security/rules/${ruleId}`)
        .set('Authorization', `Bearer ${authToken}`);
      expect(delRes.status).toBe(200);
    });
  });
});
