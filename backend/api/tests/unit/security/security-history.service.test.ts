import { describe, it, expect, beforeEach, vi } from 'vitest';
import SecurityHistoryService from '../../../lib/modules/services/security/security-history.service';
import SecurityHistoryModel from '../../../lib/modules/schemas/security/security-history.schema';
import SseService from '../../../lib/modules/services/sse/sse.service';
import { createTestUser } from '../../helpers/auth.helper';
import { Types } from 'mongoose';

describe('SecurityHistoryService', () => {
  let service: SecurityHistoryService;
  let mockSseService: SseService;

  beforeEach(async () => {
    await SecurityHistoryModel.deleteMany({});
    mockSseService = {
      activeSessionsCount: 0,
      broadcast: vi.fn(),
    } as unknown as SseService;
    service = new SecurityHistoryService(mockSseService);
  });

  it('should save a history entry and broadcast via SSE when sessions are active', async () => {
    const activeSse = {
      activeSessionsCount: 1,
      broadcast: vi.fn(),
    } as unknown as SseService;
    const sseService = new SecurityHistoryService(activeSse);
    const userId = new Types.ObjectId();

    const entry = await sseService.addHistoryEntry('motion_sensor', 1, userId);

    expect(entry.name).toBe('motion_sensor');
    expect(entry.state).toBe(1);
    expect(activeSse.broadcast).toHaveBeenCalledWith(
      'security',
      'history_updated',
      expect.any(Array),
    );
  });

  it('should return populated history sorted by newest first with limit', async () => {
    const { user } = await createTestUser();
    await service.addHistoryEntry('motion_sensor', 1, user._id);
    await service.addHistoryEntry('motion_sensor', 0, user._id);

    const history = await service.getHistory(1);
    expect(history).toHaveLength(1);
    expect(history[0].state).toBe(0);
  });

  it('should reset all history entries and broadcast empty array via SSE', async () => {
    const activeSse = {
      activeSessionsCount: 2,
      broadcast: vi.fn(),
    } as unknown as SseService;
    const sseService = new SecurityHistoryService(activeSse);
    await sseService.addHistoryEntry('motion_sensor', 1);

    const res = await sseService.resetHistory();
    expect(res.deletedCount).toBe(1);
    expect(activeSse.broadcast).toHaveBeenCalledWith('security', 'history_updated', []);
  });
});
