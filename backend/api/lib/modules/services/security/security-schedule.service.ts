import SecurityScheduleModel from '../../schemas/security/security-schedule.schema';
import { ISecuritySchedule } from '../../models/security/security-schedule.model';
import { Types } from 'mongoose';
import logger from '../../../utils/logger';
import SecurityService from './security.service';
import SseService from '../sse/sse.service';
import {
  DEFAULT_SCHEDULE_CHECK_INTERVAL_MS,
  getScheduleTimeContext,
  resolveTargetStateForRule,
} from '../../../utils/schedule';

/**
 * @interface CreateSecurityRuleData
 * @description Dane wejściowe do utworzenia nowej reguły harmonogramu bezpieczeństwa.
 */
export interface CreateSecurityRuleData {
  name: string;
  days: number[];
  startTime: string;
  endTime: string;
  sensors: string[];
  userId?: Types.ObjectId;
}

/**
 * @class SecurityScheduleService
 * @description Serwis odpowiedzialny za zarządzanie regułami harmonogramu bezpieczeństwa (Schedule).
 * Umożliwia pobieranie, dodawanie, włączanie/wyłączanie oraz usuwanie reguł czasowych.
 */
class SecurityScheduleService {
  /** Identyfikator timera sprawdzającego reguły harmonogramu bezpieczeństwa. */
  private schedulerInterval: ReturnType<typeof setInterval> | null = null;

  /** Ostatnia przetworzona minuta (`YYYY-MM-DD-HH:mm`), zapobiegająca powtórzeniom w tej samej minucie. */
  private lastProcessedMinute: string | null = null;

  /**
   * @constructor
   * @param securityService - Opcjonalny serwis sterowania bezpieczeństwem do automatycznego wykonywania reguł.
   * @param sseService - Opcjonalny serwis odpowiedzialny za obsługę Server-Sent Events.
   * @param checkIntervalMs - Częstotliwość sprawdzania harmonogramu w milisekundach.
   */
  constructor(
    private securityService?: SecurityService,
    private sseService?: SseService,
    checkIntervalMs: number = DEFAULT_SCHEDULE_CHECK_INTERVAL_MS,
  ) {
    this.startScheduler(checkIntervalMs);
  }

  /**
   * Uruchamia cykliczne sprawdzanie reguł harmonogramu bezpieczeństwa.
   *
   * @param intervalMs - Odstęp pomiędzy kolejnymi sprawdzeniami w milisekundach.
   * @returns {void}
   */
  private startScheduler(intervalMs: number): void {
    if (!this.securityService) {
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
   * Zatrzymuje cykliczny scheduler harmonogramu bezpieczeństwa.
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
   * Sprawdza aktywne reguły harmonogramu dla bieżącej minuty i wyzwala zmianę stanu czujników.
   *
   * @param now - Opcjonalna data referencyjna (używana m.in. w testach).
   * @returns {Promise<void>}
   */
  public async processSchedules(now: Date = new Date()): Promise<void> {
    if (!this.securityService) {
      return;
    }

    const { dayIndex, currentTime, minuteKey } = getScheduleTimeContext(now);
    if (this.lastProcessedMinute === minuteKey) {
      return;
    }
    this.lastProcessedMinute = minuteKey;

    try {
      const activeRules = await SecurityScheduleModel.find({
        active: true,
        days: dayIndex,
      }).lean();

      for (const rule of activeRules) {
        const targetState = resolveTargetStateForRule(rule, currentTime);
        if (targetState === null) {
          continue;
        }

        for (const sensorName of rule.sensors) {
          try {
            await this.securityService.updateSecurityState(sensorName, targetState, rule.userId);
          } catch (error) {
            if (error instanceof Error && error.message === 'hardware_offline') {
              logger.warn(
                `Skipped security rule "${rule.name}" for "${sensorName}": hardware board is offline`,
              );
            } else {
              logger.error(
                `Error executing security rule "${rule.name}" for "${sensorName}":`,
                error,
              );
            }
          }
        }
      }
    } catch (error) {
      logger.error('Error processing security schedule rules:', error);
    }
  }

  /**
   * Pobiera listę wszystkich reguł harmonogramu bezpieczeństwa posortowanych od najnowszych.
   *
   * @returns {Promise<ISecuritySchedule[]>}
   */
  public async getRules(): Promise<ISecuritySchedule[]> {
    try {
      return await SecurityScheduleModel.find().sort({ createdAt: -1 }).lean();
    } catch (error) {
      logger.error('Error fetching security schedule rules:', error);
      throw error;
    }
  }

  /**
   * Tworzy nową regułę harmonogramu bezpieczeństwa.
   *
   * @param data - Dane nowej reguły (nazwa, dni, czasy, lista czujników, userId)
   * @returns {Promise<ISecuritySchedule>} Utworzona reguła
   */
  public async createRule(data: CreateSecurityRuleData): Promise<ISecuritySchedule> {
    try {
      const rule = await SecurityScheduleModel.create({
        name: data.name,
        days: data.days,
        startTime: data.startTime,
        endTime: data.endTime,
        sensors: data.sensors && data.sensors.length > 0 ? data.sensors : ['motion_sensor'],
        active: true,
        userId: data.userId,
      });
      logger.info(`Created new security schedule rule "${rule.name}" (${rule._id})`);
      await this.broadcastRules();
      return rule;
    } catch (error) {
      logger.error('Error creating security schedule rule:', error);
      throw error;
    }
  }

  /**
   * Przełącza status aktywności reguły (lub ustawia zadany stan).
   *
   * @param id - ID reguły
   * @param active - Opcjonalny stan aktywności (jeśli brak, przełącza na przeciwny)
   * @returns {Promise<ISecuritySchedule | null>} Zaktualizowana reguła lub null jeśli nie znaleziono
   */
  public async toggleRule(id: string, active?: boolean): Promise<ISecuritySchedule | null> {
    try {
      if (!Types.ObjectId.isValid(id)) {
        return null;
      }
      const rule = await SecurityScheduleModel.findById(id);
      if (!rule) {
        return null;
      }
      rule.active = typeof active === 'boolean' ? active : !rule.active;
      await rule.save();
      logger.info(
        `Toggled security schedule rule "${rule.name}" (${rule._id}) active: ${rule.active}`,
      );
      await this.broadcastRules();
      return rule;
    } catch (error) {
      logger.error(`Error toggling security schedule rule ${id}:`, error);
      throw error;
    }
  }

  /**
   * Usuwa regułę harmonogramu bezpieczeństwa po ID.
   *
   * @param id - ID reguły do usunięcia
   * @returns {Promise<boolean>} True jeśli usunięto, false jeśli nie znaleziono lub błędny ID
   */
  public async deleteRule(id: string): Promise<boolean> {
    try {
      if (!Types.ObjectId.isValid(id)) {
        return false;
      }
      const result = await SecurityScheduleModel.deleteOne({ _id: new Types.ObjectId(id) });
      logger.info(`Deleted security schedule rule ${id}, deletedCount: ${result.deletedCount}`);
      if (result.deletedCount > 0) {
        await this.broadcastRules();
      }
      return result.deletedCount > 0;
    } catch (error) {
      logger.error(`Error deleting security schedule rule ${id}:`, error);
      throw error;
    }
  }

  /**
   * Pobiera aktualną listę reguł harmonogramu bezpieczeństwa i rozgłasza ją przez SSE,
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
      this.sseService.broadcast('security', 'schedule_updated', rules);
    } catch (error) {
      logger.error('Error broadcasting security schedule rules via SSE:', error);
    }
  }
}

export default SecurityScheduleService;
