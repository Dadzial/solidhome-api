import LightScheduleModel from '../../schemas/lights/lights-schedule.schema';
import { ILightSchedule } from '../../models/lights/lights-schedule.model';
import { Types } from 'mongoose';
import logger from '../../../utils/logger';
import LightsControlService, { DEFAULT_LIGHTS } from './lights-control.service';
import SseService from '../sse/sse.service';
import {
  DEFAULT_SCHEDULE_CHECK_INTERVAL_MS,
  getScheduleTimeContext,
  resolveTargetStateForRule,
} from '../../../utils/schedule';

/**
 * @interface CreateRuleData
 * @description Dane wejściowe do utworzenia nowej reguły harmonogramu oświetlenia.
 */
export interface CreateRuleData {
  name: string;
  days: number[];
  startTime: string;
  endTime: string;
  rooms: string[];
  userId?: Types.ObjectId;
}

/**
 * @class LightsScheduleService
 * @description Serwis odpowiedzialny za zarządzanie regułami harmonogramu oświetlenia (Schedule) w systemie.
 * Umożliwia pobieranie, dodawanie, włączanie/wyłączanie oraz usuwanie reguł czasowych.
 */
class LightsScheduleService {
  /** Identyfikator timera sprawdzającego reguły harmonogramu. */
  private schedulerInterval: ReturnType<typeof setInterval> | null = null;

  /** Ostatnia przetworzona minuta (`YYYY-MM-DD-HH:mm`), zapobiegająca powtórzeniom w tej samej minucie. */
  private lastProcessedMinute: string | null = null;

  /**
   * @constructor
   * @param lightsService - Opcjonalny serwis sterowania światłami do automatycznego wykonywania reguł.
   * @param sseService - Opcjonalny serwis odpowiedzialny za obsługę Server-Sent Events.
   * @param checkIntervalMs - Częstotliwość sprawdzania harmonogramu w milisekundach.
   */
  constructor(
    private lightsService?: LightsControlService,
    private sseService?: SseService,
    checkIntervalMs: number = DEFAULT_SCHEDULE_CHECK_INTERVAL_MS,
  ) {
    this.startScheduler(checkIntervalMs);
  }

  /**
   * Uruchamia cykliczne sprawdzanie reguł harmonogramu oświetlenia.
   *
   * @param intervalMs - Odstęp pomiędzy kolejnymi sprawdzeniami w milisekundach.
   * @returns {void}
   */
  private startScheduler(intervalMs: number): void {
    if (!this.lightsService) {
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
   * Zatrzymuje cykliczny scheduler harmonogramu oświetlenia.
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
   * Sprawdza aktywne reguły harmonogramu dla bieżącej minuty i wyzwala zmianę stanu świateł.
   *
   * @param now - Opcjonalna data referencyjna (używana m.in. w testach).
   * @returns {Promise<void>}
   */
  public async processSchedules(now: Date = new Date()): Promise<void> {
    if (!this.lightsService) {
      return;
    }

    const { dayIndex, currentTime, minuteKey } = getScheduleTimeContext(now);
    if (this.lastProcessedMinute === minuteKey) {
      return;
    }
    this.lastProcessedMinute = minuteKey;

    try {
      const activeRules = await LightScheduleModel.find({
        active: true,
        days: dayIndex,
      }).lean();

      for (const rule of activeRules) {
        const targetState = resolveTargetStateForRule(rule, currentTime);
        if (targetState === null) {
          continue;
        }

        const roomsToUpdate = rule.rooms.includes('entireHouse') ? DEFAULT_LIGHTS : rule.rooms;

        for (const room of roomsToUpdate) {
          try {
            await this.lightsService.updateLightState(room, targetState, rule.userId);
          } catch (error) {
            if (error instanceof Error && error.message === 'hardware_offline') {
              logger.warn(` Skipped rule "${rule.name}" for "${room}": hardware board is offline`);
            } else {
              logger.error(`Error executing rule "${rule.name}" for "${room}":`, error);
            }
          }
        }
      }
    } catch (error) {
      logger.error('Error processing schedule rules:', error);
    }
  }

  /**
   * Pobiera listę wszystkich reguł harmonogramu posortowanych od najnowszych.
   *
   * @returns {Promise<ILightSchedule[]>}
   */
  public async getRules(): Promise<ILightSchedule[]> {
    try {
      return await LightScheduleModel.find().sort({ createdAt: -1 }).lean();
    } catch (error) {
      logger.error('Error fetching schedule rules:', error);
      throw error;
    }
  }

  /**
   * Tworzy nową regułę harmonogramu oświetlenia.
   *
   * @param data - Dane nowej reguły (nazwa, dni, czasy, pokoje, userId)
   * @returns {Promise<ILightSchedule>} Utworzona reguła
   */
  public async createRule(data: CreateRuleData): Promise<ILightSchedule> {
    try {
      const rule = await LightScheduleModel.create({
        name: data.name,
        days: data.days,
        startTime: data.startTime,
        endTime: data.endTime,
        rooms: data.rooms && data.rooms.length > 0 ? data.rooms : ['entireHouse'],
        active: true,
        userId: data.userId,
      });
      logger.info(`Created new schedule rule "${rule.name}" (${rule._id})`);
      await this.broadcastRules();
      return rule;
    } catch (error) {
      logger.error('Error creating schedule rule:', error);
      throw error;
    }
  }

  /**
   * Przełącza status aktywności reguły (lub ustawia zadany stan).
   *
   * @param id - ID reguły
   * @param active - Opcjonalny stan aktywności (jeśli brak, przełącza na przeciwny)
   * @returns {Promise<ILightSchedule | null>} Zaktualizowana reguła lub null jeśli nie znaleziono
   */
  public async toggleRule(id: string, active?: boolean): Promise<ILightSchedule | null> {
    try {
      if (!Types.ObjectId.isValid(id)) {
        return null;
      }
      const rule = await LightScheduleModel.findById(id);
      if (!rule) {
        return null;
      }
      rule.active = typeof active === 'boolean' ? active : !rule.active;
      await rule.save();
      logger.info(`Toggled schedule rule "${rule.name}" (${rule._id}) active: ${rule.active}`);
      await this.broadcastRules();
      return rule;
    } catch (error) {
      logger.error(`Error toggling schedule rule ${id}:`, error);
      throw error;
    }
  }

  /**
   * Usuwa regułę harmonogramu oświetlenia po ID.
   *
   * @param id - ID reguły do usunięcia
   * @returns {Promise<boolean>} True jeśli usunięto, false jeśli nie znaleziono lub błędny ID
   */
  public async deleteRule(id: string): Promise<boolean> {
    try {
      if (!Types.ObjectId.isValid(id)) {
        return false;
      }
      const result = await LightScheduleModel.deleteOne({ _id: new Types.ObjectId(id) });
      logger.info(`Deleted schedule rule ${id}, deletedCount: ${result.deletedCount}`);
      if (result.deletedCount > 0) {
        await this.broadcastRules();
      }
      return result.deletedCount > 0;
    } catch (error) {
      logger.error(`Error deleting schedule rule ${id}:`, error);
      throw error;
    }
  }

  /**
   * Pobiera aktualną listę reguł harmonogramu świateł i rozgłasza ją przez SSE,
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
      this.sseService.broadcast('lights', 'schedule_updated', rules);
    } catch (error) {
      logger.error('Error broadcasting light schedule rules via SSE:', error);
    }
  }
}

export default LightsScheduleService;
