import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import EntrancesScheduleService from '../../../lib/modules/services/entrances/entrances-schedule.service';
import EntrancesService from '../../../lib/modules/services/entrances/entrances.service';
import EntranceScheduleModel from '../../../lib/modules/schemas/entrances/entrances-schedule.schema';
import SseService from '../../../lib/modules/services/sse/sse.service';
import { Types } from 'mongoose';

describe('EntrancesScheduleService', () => {
  let service: EntrancesScheduleService;

  beforeEach(() => {
    service = new EntrancesScheduleService();
  });

  afterEach(() => {
    service.stopScheduler();
  });

  describe('createRule', () => {
    it('should create a schedule rule with specified entrances and active=true', async () => {
      const userId = new Types.ObjectId();
      const rule = await service.createRule({
        name: 'Poranne otwarcie bramy',
        days: [0, 1, 2, 3, 4],
        startTime: '07:00',
        endTime: '07:15',
        entrances: ['garage_gate'],
        userId,
      });

      expect(rule.name).toBe('Poranne otwarcie bramy');
      expect(rule.days).toEqual([0, 1, 2, 3, 4]);
      expect(rule.entrances).toEqual(['garage_gate']);
      expect(rule.active).toBe(true);
      expect(rule.userId?.toString()).toBe(userId.toString());
    });

    it('should default entrances to ["garage_gate"] when empty array is provided', async () => {
      const rule = await service.createRule({
        name: 'Domyslne wejscie',
        days: [0],
        startTime: '08:00',
        endTime: '09:00',
        entrances: [],
      });

      expect(rule.entrances).toEqual(['garage_gate']);
    });

    it('should throw error when database create fails', async () => {
      vi.spyOn(EntranceScheduleModel, 'create').mockRejectedValueOnce(
        new Error('Rule creation failed'),
      );

      await expect(
        service.createRule({
          name: 'Fail',
          days: [0],
          startTime: '10:00',
          endTime: '11:00',
          entrances: ['garage_gate'],
        }),
      ).rejects.toThrow('Rule creation failed');
    });
  });

  describe('getRules', () => {
    it('should return rules sorted by createdAt descending', async () => {
      await service.createRule({
        name: 'Regula 1',
        days: [1],
        startTime: '08:00',
        endTime: '09:00',
        entrances: ['garage_gate'],
      });
      await new Promise((r) => setTimeout(r, 10));
      await service.createRule({
        name: 'Regula 2',
        days: [2],
        startTime: '10:00',
        endTime: '11:00',
        entrances: ['garage_gate'],
      });

      const rules = await service.getRules();
      expect(rules.length).toBe(2);
      expect(rules[0].name).toBe('Regula 2');
      expect(rules[1].name).toBe('Regula 1');
    });

    it('should throw error when query fails', async () => {
      vi.spyOn(EntranceScheduleModel, 'find').mockImplementationOnce(() => {
        throw new Error('Find rules error');
      });

      await expect(service.getRules()).rejects.toThrow('Find rules error');
    });
  });

  describe('toggleRule', () => {
    it('should toggle active boolean to opposite when explicit value is not passed', async () => {
      const rule = await service.createRule({
        name: 'Do przelaczenia',
        days: [1],
        startTime: '12:00',
        endTime: '13:00',
        entrances: ['garage_gate'],
      });

      const toggledOff = await service.toggleRule(rule._id.toString());
      expect(toggledOff!.active).toBe(false);

      const toggledOn = await service.toggleRule(rule._id.toString());
      expect(toggledOn!.active).toBe(true);
    });

    it('should set active to explicit boolean value when provided', async () => {
      const rule = await service.createRule({
        name: 'Explicit',
        days: [1],
        startTime: '12:00',
        endTime: '13:00',
        entrances: ['garage_gate'],
      });

      const updated = await service.toggleRule(rule._id.toString(), false);
      expect(updated!.active).toBe(false);
    });

    it('should return null when ID is invalid ObjectId', async () => {
      const res = await service.toggleRule('invalid-id');
      expect(res).toBeNull();
    });

    it('should return null when rule is not found', async () => {
      const fakeId = new Types.ObjectId().toString();
      const res = await service.toggleRule(fakeId);
      expect(res).toBeNull();
    });
  });

  describe('deleteRule', () => {
    it('should delete rule by valid ID and return true', async () => {
      const rule = await service.createRule({
        name: 'Do usuniecia',
        days: [1],
        startTime: '12:00',
        endTime: '13:00',
        entrances: ['garage_gate'],
      });

      const result = await service.deleteRule(rule._id.toString());
      expect(result).toBe(true);

      const found = await EntranceScheduleModel.findById(rule._id);
      expect(found).toBeNull();
    });

    it('should return false when ID is invalid', async () => {
      const result = await service.deleteRule('bad-id');
      expect(result).toBe(false);
    });

    it('should return false when rule does not exist', async () => {
      const result = await service.deleteRule(new Types.ObjectId().toString());
      expect(result).toBe(false);
    });
  });

  describe('processSchedules', () => {
    it('should trigger updateEntranceState at startTime and endTime for matching day and avoid duplicate minute execution', async () => {
      const mockEntrancesService = {
        updateEntranceState: vi.fn().mockResolvedValue({}),
      } as unknown as EntrancesService;
      const scheduledService = new EntrancesScheduleService(
        mockEntrancesService,
        undefined,
        60_000,
      );

      try {
        // 2026-12-07 is Monday -> dayIndex = 0
        await scheduledService.createRule({
          name: 'Poranny wyjazd',
          days: [0],
          startTime: '07:30',
          endTime: '07:45',
          entrances: ['garage_gate'],
        });

        const startDate = new Date(2026, 11, 7, 7, 30, 0);
        await scheduledService.processSchedules(startDate);
        // Same minute again should be ignored
        await scheduledService.processSchedules(new Date(2026, 11, 7, 7, 30, 30));

        expect(mockEntrancesService.updateEntranceState).toHaveBeenCalledTimes(1);
        expect(mockEntrancesService.updateEntranceState).toHaveBeenCalledWith(
          'garage_gate',
          1,
          undefined,
        );

        const endDate = new Date(2026, 11, 7, 7, 45, 0);
        await scheduledService.processSchedules(endDate);

        expect(mockEntrancesService.updateEntranceState).toHaveBeenCalledTimes(2);
        expect(mockEntrancesService.updateEntranceState).toHaveBeenLastCalledWith(
          'garage_gate',
          0,
          undefined,
        );
      } finally {
        scheduledService.stopScheduler();
      }
    });
  });

  describe('SSE schedule_updated broadcast', () => {
    it('should broadcast schedule_updated on createRule, toggleRule and deleteRule when SSE sessions are active', async () => {
      const mockSse = {
        activeSessionsCount: 1,
        broadcast: vi.fn(),
      } as unknown as SseService;
      const sseScheduleService = new EntrancesScheduleService(undefined, mockSse, 60_000);

      try {
        const created = await sseScheduleService.createRule({
          name: 'SSE Entrance Rule',
          days: [0],
          startTime: '07:00',
          endTime: '07:15',
          entrances: ['garage_gate'],
        });
        expect(mockSse.broadcast).toHaveBeenCalledWith(
          'entrances',
          'schedule_updated',
          expect.any(Array),
        );

        await sseScheduleService.toggleRule(created._id.toString(), false);
        expect(mockSse.broadcast).toHaveBeenCalledTimes(2);

        await sseScheduleService.deleteRule(created._id.toString());
        expect(mockSse.broadcast).toHaveBeenCalledTimes(3);
        expect(mockSse.broadcast).toHaveBeenLastCalledWith('entrances', 'schedule_updated', []);
      } finally {
        sseScheduleService.stopScheduler();
      }
    });
  });
});
