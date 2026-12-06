import EntranceScheduleModel from '../../schemas/entrances/entrances-schedule.schema';
import { IEntranceSchedule } from '../../models/entrances/entrances-schedule.model';
import { Types } from 'mongoose';
import logger from '../../../utils/logger';
import EntrancesService from './entrances.service';
import SseService from '../sse/sse.service';
import {
  DEFAULT_SCHEDULE_CHECK_INTERVAL_MS,
  getScheduleTimeContext,
  resolveTargetStateForRule,
} from '../../../utils/schedule';

/**
 * @interface CreateEntranceRuleData
 * @description Dane wejściowe do utworzenia nowej reguły harmonogramu wejść.
 */
export interface CreateEntranceRuleData {
  name: string;
  days: number[];
  startTime: string;
  endTime: string;
  entrances: string[];
  userId?: Types.ObjectId;
}

/**
 * @class EntrancesScheduleService
 * @description Serwis odpowiedzialny za zarządzanie regułami harmonogramu wejść (Schedule) w systemie.
 * Umożliwia pobieranie, dodawanie, włączanie/wyłączanie oraz usuwanie reguł czasowych.
 */
class EntrancesScheduleService {
  /** Identyfikator timera sprawdzającego reguły harmonogramu wejść. */
  private schedulerInterval: ReturnType<typeof setInterval> | null = null;

  /** Ostatnia przetworzona minuta (`YYYY-MM-DD-HH:mm`), zapobiegająca powtórzeniom w tej samej minucie. */
  private lastProcessedMinute: string | null = null;

  /**
   * @constructor
   * @param entrancesService - Opcjonalny serwis sterowania wejściami do automatycznego wykonywania reguł.
   * @param sseService - Opcjonalny serwis odpowiedzialny za obsługę Server-Sent Events.
   * @param checkIntervalMs - Częstotliwość sprawdzania harmonogramu w milisekundach.
   */
  constructor(
    private entrancesService?: EntrancesService,
    private sseService?: SseService,
    checkIntervalMs: number = DEFAULT_SCHEDULE_CHECK_INTERVAL_MS,
  ) {
    this.startScheduler(checkIntervalMs);
  }

  /**
   * Uruchamia cykliczne sprawdzanie reguł harmonogramu wejść.
   *
   * @param intervalMs - Odstęp pomiędzy kolejnymi sprawdzeniami w milisekundach.
   * @returns {void}
   */
  private startScheduler(intervalMs: number): void {
    if (!this.entrancesService) {
      return;
    }

    this.schedulerInterval = setInterval(() => {
      void this.processSchedules();
    }, intervalMs);

    if (this.schedulerInterval?.unref) {
      this.schedulerInterval.unref();
    }
  }

  /**
   * Zatrzymuje cykliczny scheduler harmonogramu wejść.
   *
   * @returns {void}
   */
  public stopScheduler(): void {
    if (this.schedulerInterval) {
      clearInterval(this.schedulerInterval);
      this.schedulerInterval = null;
    }
  }

  /**
   * Sprawdza aktywne reguły harmonogramu dla bieżącej minuty i wyzwala zmianę stanu wejść.
   *
   * @param now - Opcjonalna data referencyjna (używana m.in. w testach).
   * @returns {Promise<void>}
   */
  public async processSchedules(now: Date = new Date()): Promise<void> {
    if (!this.entrancesService) {
      return;
    }

    const { dayIndex, currentTime, minuteKey } = getScheduleTimeContext(now);
    if (this.lastProcessedMinute === minuteKey) {
      return;
    }
    this.lastProcessedMinute = minuteKey;

    try {
      const activeRules = await EntranceScheduleModel.find({
        active: true,
        days: dayIndex,
      }).lean();

      for (const rule of activeRules) {
        const targetState = resolveTargetStateForRule(rule, currentTime);
        if (targetState === null) {
          continue;
        }

        for (const entranceName of rule.entrances) {
          try {
            await this.entrancesService.updateEntranceState(entranceName, targetState, rule.userId);
          } catch (error) {
            if (error instanceof Error && error.message === 'hardware_offline') {
              logger.warn(
                `Skipped rule "${rule.name}" for "${entranceName}": hardware board is offline`,
              );
            } else {
              logger.error(`Error executing rule "${rule.name}" for "${entranceName}":`, error);
            }
          }
        }
      }
    } catch (error) {
      logger.error('Error processing schedule rules:', error);
    }
  }

  /**
   * Pobiera listę wszystkich reguł harmonogramu wejść posortowanych od najnowszych.
   *
   * @returns {Promise<IEntranceSchedule[]>}
   */
  public async getRules(): Promise<IEntranceSchedule[]> {
    try {
      return await EntranceScheduleModel.find().sort({ createdAt: -1 }).lean();
    } catch (error) {
      logger.error('Error fetching entrance schedule rules:', error);
      throw error;
    }
  }

  /**
   * Tworzy nową regułę harmonogramu wejść.
   *
   * @param data - Dane nowej reguły (nazwa, dni, czasy, lista wejść, userId)
   * @returns {Promise<IEntranceSchedule>} Utworzona reguła
   */
  public async createRule(data: CreateEntranceRuleData): Promise<IEntranceSchedule> {
    try {
      const rule = await EntranceScheduleModel.create({
        name: data.name,
        days: data.days,
        startTime: data.startTime,
        endTime: data.endTime,
        entrances: data.entrances && data.entrances.length > 0 ? data.entrances : ['garage_gate'],
        active: true,
        userId: data.userId,
      });
      logger.info(`Created new entrance schedule rule "${rule.name}" (${rule._id})`);
      await this.broadcastRules();
      return rule;
    } catch (error) {
      logger.error('Error creating entrance schedule rule:', error);
      throw error;
    }
  }

  /**
   * Przełącza status aktywności reguły (lub ustawia zadany stan).
   *
   * @param id - ID reguły
   * @param active - Opcjonalny stan aktywności (jeśli brak, przełącza na przeciwny)
   * @returns {Promise<IEntranceSchedule | null>} Zaktualizowana reguła lub null jeśli nie znaleziono
   */
  public async toggleRule(id: string, active?: boolean): Promise<IEntranceSchedule | null> {
    try {
      if (!Types.ObjectId.isValid(id)) {
        return null;
      }
      const rule = await EntranceScheduleModel.findById(id);
      if (!rule) {
        return null;
      }
      rule.active = typeof active === 'boolean' ? active : !rule.active;
      await rule.save();
      logger.info(
        `Toggled entrance schedule rule "${rule.name}" (${rule._id}) active: ${rule.active}`,
      );
      await this.broadcastRules();
      return rule;
    } catch (error) {
      logger.error(`Error toggling entrance schedule rule ${id}:`, error);
      throw error;
    }
  }

  /**
   * Usuwa regułę harmonogramu wejść po ID.
   *
   * @param id - ID reguły do usunięcia
   * @returns {Promise<boolean>} True jeśli usunięto, false jeśli nie znaleziono lub błędny ID
   */
  public async deleteRule(id: string): Promise<boolean> {
    try {
      if (!Types.ObjectId.isValid(id)) {
        return false;
      }
      const result = await EntranceScheduleModel.deleteOne({ _id: new Types.ObjectId(id) });
      logger.info(`Deleted entrance schedule rule ${id}, deletedCount: ${result.deletedCount}`);
      if (result.deletedCount > 0) {
        await this.broadcastRules();
      }
      return result.deletedCount > 0;
    } catch (error) {
      logger.error(`Error deleting entrance schedule rule ${id}:`, error);
      throw error;
    }
  }

  /**
   * Pobiera aktualną listę reguł harmonogramu wejść i rozgłasza ją przez SSE,
   * jeśli istnieje co najmniej jedna aktywna sesja SSE.
   *
   * @returns {Promise<void>}
   */
  private async broadcastRules(): Promise<void> {
    if (!this.sseService || this.sseService.activeSessionsCount === 0) {
      return;
    }

    try {
      const rules = await this.getRules();
      this.sseService.broadcast('entrances', 'schedule_updated', rules);
    } catch (error) {
      logger.error('Error broadcasting entrance schedule rules via SSE:', error);
    }
  }
}

export default EntrancesScheduleService;
