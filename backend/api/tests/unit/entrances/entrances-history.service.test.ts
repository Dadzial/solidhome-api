import { describe, it, expect, beforeEach, vi } from 'vitest';
import EntrancesHistoryService from '../../../lib/modules/services/entrances/entrances-history.service';
import EntranceHistoryModel from '../../../lib/modules/schemas/entrances/entrances-history.schema';
import UserModel from '../../../lib/modules/schemas/user/user.schema';
import SseService from '../../../lib/modules/services/sse/sse.service';
import { Types } from 'mongoose';

describe('EntrancesHistoryService', () => {
  let service: EntrancesHistoryService;

  beforeEach(() => {
    service = new EntrancesHistoryService();
  });

  describe('addHistoryEntry', () => {
    it('should create and return a history log entry with name, state, and userId', async () => {
      const userId = new Types.ObjectId();
      const entry = await service.addHistoryEntry('garage_gate', 1, userId);

      expect(entry).toBeDefined();
      expect(entry.name).toBe('garage_gate');
      expect(entry.state).toBe(1);
      expect(entry.userId?.toString()).toBe(userId.toString());

      const inDb = await EntranceHistoryModel.findById(entry._id);
      expect(inDb).not.toBeNull();
      expect(inDb!.name).toBe('garage_gate');
    });

    it('should allow adding entry without userId', async () => {
      const entry = await service.addHistoryEntry('garage_gate', 0);
      expect(entry.name).toBe('garage_gate');
      expect(entry.state).toBe(0);
      expect(entry.userId).toBeUndefined();
    });

    it('should throw error when database create fails', async () => {
      vi.spyOn(EntranceHistoryModel, 'create').mockRejectedValueOnce(new Error('DB create error'));

      await expect(service.addHistoryEntry('garage_gate', 1)).rejects.toThrow('DB create error');
    });
  });

  describe('getHistory', () => {
    it('should return history entries sorted by createdAt descending with populated user info', async () => {
      const user = await UserModel.create({ email: 'user@entrances.com', userName: 'gateUser' });

      await service.addHistoryEntry('garage_gate', 1, user._id);
      await new Promise((resolve) => setTimeout(resolve, 10));
      await service.addHistoryEntry('garage_gate', 0, user._id);

      const history = await service.getHistory(10);
      expect(history.length).toBe(2);
      expect(history[0].state).toBe(0);
      expect(history[1].state).toBe(1);
      expect((history[0].userId as unknown as { userName: string }).userName).toBe('gateUser');
      expect((history[0].userId as unknown as { email: string }).email).toBe('user@entrances.com');
    });

    it('should respect the limit parameter', async () => {
      await service.addHistoryEntry('garage_gate', 1);
      await service.addHistoryEntry('garage_gate', 0);
      await service.addHistoryEntry('garage_gate', 1);

      const history = await service.getHistory(2);
      expect(history.length).toBe(2);
    });

    it('should throw error when query fails', async () => {
      vi.spyOn(EntranceHistoryModel, 'find').mockImplementationOnce(() => {
        throw new Error('Find error');
      });

      await expect(service.getHistory()).rejects.toThrow('Find error');
    });
  });

  describe('resetHistory', () => {
    it('should remove all history entries from database', async () => {
      await service.addHistoryEntry('garage_gate', 1);
      await service.addHistoryEntry('garage_gate', 0);

      const preCount = await EntranceHistoryModel.countDocuments();
      expect(preCount).toBe(2);

      const resetResult = await service.resetHistory();
      expect(resetResult.deletedCount).toBe(2);

      const postCount = await EntranceHistoryModel.countDocuments();
      expect(postCount).toBe(0);
    });

    it('should broadcast empty history_updated when SSE sessions are active', async () => {
      const mockSse = {
        activeSessionsCount: 1,
        broadcast: vi.fn(),
      } as unknown as SseService;
      const sseHistoryService = new EntrancesHistoryService(mockSse);

      await sseHistoryService.resetHistory();

      expect(mockSse.broadcast).toHaveBeenCalledWith('entrances', 'history_updated', []);
    });

    it('should throw error when deleteMany fails', async () => {
      vi.spyOn(EntranceHistoryModel, 'deleteMany').mockRejectedValueOnce(new Error('Reset error'));

      await expect(service.resetHistory()).rejects.toThrow('Reset error');
    });
  });

  describe('SSE history_updated broadcast', () => {
    it('should broadcast history_updated on addHistoryEntry when SSE sessions are active', async () => {
      const mockSse = {
        activeSessionsCount: 2,
        broadcast: vi.fn(),
      } as unknown as SseService;
      const sseHistoryService = new EntrancesHistoryService(mockSse);

      await sseHistoryService.addHistoryEntry('garage_gate', 1);

      expect(mockSse.broadcast).toHaveBeenCalledWith(
        'entrances',
        'history_updated',
        expect.any(Array),
      );
    });
  });
});
