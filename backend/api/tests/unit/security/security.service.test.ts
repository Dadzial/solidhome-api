import { describe, it, expect, beforeEach, vi } from 'vitest';
import SecurityService, {
  DEFAULT_SECURITY_SENSORS,
} from '../../../lib/modules/services/security/security.service';
import SecurityModel from '../../../lib/modules/schemas/security/security.schema';
import SecurityHistoryService from '../../../lib/modules/services/security/security-history.service';
import MqttService from '../../../lib/modules/services/mqtt/mqtt.service';
import SseService from '../../../lib/modules/services/sse/sse.service';
import HardwareStatusService from '../../../lib/modules/services/hardware/hardware-status.service';
import { seedDefaultSecuritySensors } from '../../helpers/security.helper';
import { Types } from 'mongoose';

describe('SecurityService', () => {
  let service: SecurityService;
  let mockHistoryService: SecurityHistoryService;
  let mockMqttService: MqttService;
  let mockSseService: SseService;
  let mqttCallback: ((payload: unknown) => Promise<void>) | undefined;

  beforeEach(async () => {
    await seedDefaultSecuritySensors();
    mqttCallback = undefined;

    mockHistoryService = {
      addHistoryEntry: vi.fn().mockResolvedValue({}),
      getHistory: vi.fn(),
      resetHistory: vi.fn(),
    } as unknown as SecurityHistoryService;

    mockMqttService = {
      publish: vi.fn(),
      subscribe: vi.fn((_topic: string, cb: (payload: unknown) => Promise<void>) => {
        mqttCallback = cb;
      }),
    } as unknown as MqttService;

    mockSseService = {
      broadcast: vi.fn(),
    } as unknown as SseService;

    service = new SecurityService(mockHistoryService, mockMqttService, mockSseService);
  });

  describe('initDefaultSensors', () => {
    it('should ensure all default security sensors exist in database with state 0', async () => {
      await SecurityModel.deleteMany({});
      new SecurityService(mockHistoryService);
      await new Promise((r) => setTimeout(r, 100));

      const sensors = await SecurityModel.find();
      expect(sensors.length).toBe(DEFAULT_SECURITY_SENSORS.length);
      expect(sensors[0].name).toBe('motion_sensor');
      expect(sensors[0].state).toBe(0);
      expect(sensors[0].motionState).toBe(0);
    });
  });

  describe('sendSecurityStatusToApps', () => {
    it('should return full list of security sensor objects', async () => {
      const sensors = await service.sendSecurityStatusToApps();

      expect(Array.isArray(sensors)).toBe(true);
      expect(sensors.length).toBe(DEFAULT_SECURITY_SENSORS.length);
      expect(sensors[0]).toHaveProperty('name', 'motion_sensor');
      expect(sensors[0]).toHaveProperty('state', 0);
      expect(sensors[0]).toHaveProperty('motionState', 0);
    });
  });

  describe('updateSecurityState', () => {
    it('should update sensor state, save to db, publish MQTT and broadcast SSE when state changes', async () => {
      const userId = new Types.ObjectId();
      const updated = await service.updateSecurityState('motion_sensor', 1, userId);

      expect(updated.state).toBe(1);

      const inDb = await SecurityModel.findOne({ name: 'motion_sensor' });
      expect(inDb!.state).toBe(1);

      expect(mockHistoryService.addHistoryEntry).not.toHaveBeenCalled();
      expect(mockMqttService.publish).toHaveBeenCalledWith('security/set', {
        name: 'motion_sensor',
        state: 1,
        motion_sensor: 1,
      });
      expect(mockSseService.broadcast).toHaveBeenCalledWith('security', 'security_updated', {
        name: 'motion_sensor',
        state: 1,
        motionState: 0,
        room: 'garage',
      });
    });

    it('should NOT call history, MQTT or SSE if state is unchanged', async () => {
      const result = await service.updateSecurityState('motion_sensor', 0);

      expect(result.state).toBe(0);
      expect(mockHistoryService.addHistoryEntry).not.toHaveBeenCalled();
      expect(mockMqttService.publish).not.toHaveBeenCalled();
      expect(mockSseService.broadcast).not.toHaveBeenCalled();
    });

    it('should throw hardware_offline when board is offline', async () => {
      const offlineBoard = { isBoardOnline: false } as unknown as HardwareStatusService;
      const guardedService = new SecurityService(
        mockHistoryService,
        mockMqttService,
        mockSseService,
        offlineBoard,
      );

      await expect(guardedService.updateSecurityState('motion_sensor', 1)).rejects.toThrow(
        'hardware_offline',
      );
    });
  });

  describe('MQTT subscription (security)', () => {
    it('should update motionState, record history and broadcast SSE when motion changes (1 and 0)', async () => {
      expect(mockMqttService.subscribe).toHaveBeenCalledWith('security', expect.any(Function));

      await SecurityModel.updateOne({ name: 'motion_sensor' }, { state: 1 });
      await mqttCallback?.({ name: 'motion_sensor', motion: 1 });

      let inDb = await SecurityModel.findOne({ name: 'motion_sensor' });
      expect(inDb!.motionState).toBe(1);
      expect(mockHistoryService.addHistoryEntry).toHaveBeenCalledWith('motion_sensor', 1);
      expect(mockSseService.broadcast).toHaveBeenCalledWith('security', 'security_updated', {
        name: 'motion_sensor',
        state: 1,
        motionState: 1,
        room: 'garage',
      });

      await mqttCallback?.({ name: 'motion_sensor', motion: 0 });

      inDb = await SecurityModel.findOne({ name: 'motion_sensor' });
      expect(inDb!.motionState).toBe(0);
      expect(mockHistoryService.addHistoryEntry).toHaveBeenCalledWith('motion_sensor', 0);
      expect(mockSseService.broadcast).toHaveBeenCalledWith('security', 'security_updated', {
        name: 'motion_sensor',
        state: 1,
        motionState: 0,
        room: 'garage',
      });
    });
  });
});
