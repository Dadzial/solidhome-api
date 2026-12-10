import { describe, it, expect, beforeEach, vi } from 'vitest';
import SecurityScheduleService from '../../../lib/modules/services/security/security-schedule.service';
import SecurityScheduleModel from '../../../lib/modules/schemas/security/security-schedule.schema';
import SseService from '../../../lib/modules/services/sse/sse.service';

describe('SecurityScheduleService', () => {
  let service: SecurityScheduleService;
  let mockSseService: SseService;

  beforeEach(async () => {
    await SecurityScheduleModel.deleteMany({});
    mockSseService = {
      activeSessionsCount: 1,
      broadcast: vi.fn(),
    } as unknown as SseService;
    service = new SecurityScheduleService(undefined, mockSseService);
  });

  it('should create rule, default sensors to ["motion_sensor"] if empty, and broadcast SSE', async () => {
    const rule = await service.createRule({
      name: 'Ochrona nocna',
      days: [0, 1, 2, 3, 4, 5, 6],
      startTime: '23:00',
      endTime: '06:00',
      sensors: [],
    });

    expect(rule.name).toBe('Ochrona nocna');
    expect(rule.sensors).toEqual(['motion_sensor']);
    expect(rule.active).toBe(true);
    expect(mockSseService.broadcast).toHaveBeenCalledWith(
      'security',
      'schedule_updated',
      expect.any(Array),
    );
  });

  it('should toggle rule active status and return null for invalid id', async () => {
    const rule = await service.createRule({
      name: 'Wyjazd',
      days: [0],
      startTime: '08:00',
      endTime: '16:00',
      sensors: ['motion_sensor'],
    });

    const toggled = await service.toggleRule(rule._id!.toString(), false);
    expect(toggled!.active).toBe(false);
    expect(await service.toggleRule('invalid-id')).toBeNull();
  });

  it('should delete rule by id', async () => {
    const rule = await service.createRule({
      name: 'Do usunięcia',
      days: [1],
      startTime: '10:00',
      endTime: '12:00',
      sensors: ['motion_sensor'],
    });

    expect(await service.deleteRule(rule._id!.toString())).toBe(true);
    expect(await service.getRules()).toHaveLength(0);
  });
});
