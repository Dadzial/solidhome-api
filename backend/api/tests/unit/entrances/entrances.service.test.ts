import { describe, it, expect, beforeEach, vi } from 'vitest';
import EntrancesService, {
  DEFAULT_ENTRANCES,
} from '../../../lib/modules/services/entrances/entrances.service';
import EntranceModel from '../../../lib/modules/schemas/entrances/entrances.schema';
import EntrancesHistoryService from '../../../lib/modules/services/entrances/entrances-history.service';
import MqttService from '../../../lib/modules/services/mqtt/mqtt.service';
import SseService from '../../../lib/modules/services/sse/sse.service';
import HardwareStatusService from '../../../lib/modules/services/hardware/hardware-status.service';
import { seedDefaultEntrances } from '../../helpers/entrances.helper';
import { Types } from 'mongoose';

describe('EntrancesService', () => {
  let service: EntrancesService;
  let mockHistoryService: EntrancesHistoryService;
  let mockMqttService: MqttService;
  let mockSseService: SseService;

  beforeEach(async () => {
    await seedDefaultEntrances();

    mockHistoryService = {
      addHistoryEntry: vi.fn().mockResolvedValue({}),
      getHistory: vi.fn(),
      resetHistory: vi.fn(),
    } as unknown as EntrancesHistoryService;

    mockMqttService = {
      publish: vi.fn(),
    } as unknown as MqttService;

    mockSseService = {
      broadcast: vi.fn(),
    } as unknown as SseService;

    service = new EntrancesService(mockHistoryService, mockMqttService, mockSseService);
  });

  describe('initDefaultEntrances', () => {
    it('should ensure all default entrances exist in database with state 0', async () => {
      await EntranceModel.deleteMany({});
      new EntrancesService(mockHistoryService);
      await new Promise((r) => setTimeout(r, 100));

      const entrances = await EntranceModel.find();
      expect(entrances.length).toBe(DEFAULT_ENTRANCES.length);

      for (const name of DEFAULT_ENTRANCES) {
        const found = entrances.find((e) => e.name === name);
        expect(found).toBeDefined();
        expect(found!.state).toBe(0);
      }
    });

    it('should handle database error during initialization without throwing', () => {
      vi.spyOn(EntranceModel, 'updateOne').mockRejectedValueOnce(
        new Error('Init entrances failure'),
      );

      const newService = new EntrancesService(mockHistoryService);
      expect(newService).toBeDefined();
    });
  });

  describe('sendEntrancesStatusToApps', () => {
    it('should return full list of entrance objects for client applications', async () => {
      const entrances = await service.sendEntrancesStatusToApps();

      expect(Array.isArray(entrances)).toBe(true);
      expect(entrances.length).toBe(DEFAULT_ENTRANCES.length);
      expect(entrances[0]).toHaveProperty('name', 'garage_gate');
      expect(entrances[0]).toHaveProperty('state', 0);
    });
  });

  describe('updateEntranceState', () => {
    it('should update entrance state, save to db, publish MQTT and broadcast SSE when state changes', async () => {
      const userId = new Types.ObjectId();
      const updated = await service.updateEntranceState('garage_gate', 1, userId);

      expect(updated.state).toBe(1);

      const inDb = await EntranceModel.findOne({ name: 'garage_gate' });
      expect(inDb!.state).toBe(1);

      expect(mockHistoryService.addHistoryEntry).toHaveBeenCalledWith('garage_gate', 1, userId);
      expect(mockMqttService.publish).toHaveBeenCalledWith('entrances/set', {
        name: 'garage_gate',
        state: 1,
        garage_gate: 1,
      });
      expect(mockSseService.broadcast).toHaveBeenCalledWith('entrances', 'entrance_updated', {
        name: 'garage_gate',
        state: 1,
      });
    });

    it('should NOT call history, MQTT or SSE if entrance state is unchanged', async () => {
      const result = await service.updateEntranceState('garage_gate', 0);

      expect(result.state).toBe(0);
      expect(mockHistoryService.addHistoryEntry).not.toHaveBeenCalled();
      expect(mockMqttService.publish).not.toHaveBeenCalled();
      expect(mockSseService.broadcast).not.toHaveBeenCalled();
    });

    it('should throw hardware_offline when boardStatusService reports offline', async () => {
      const offlineBoard = { isBoardOnline: false } as unknown as HardwareStatusService;
      const guardedService = new EntrancesService(
        mockHistoryService,
        mockMqttService,
        mockSseService,
        offlineBoard,
      );

      await expect(guardedService.updateEntranceState('garage_gate', 1)).rejects.toThrow(
        'hardware_offline',
      );
      expect(mockMqttService.publish).not.toHaveBeenCalled();
    });

    it('should throw error when entrance name does not exist in database', async () => {
      await expect(service.updateEntranceState('unknown_gate', 1)).rejects.toThrow(
        'Entrance with "unknown_gate" not found',
      );
    });
  });
});
