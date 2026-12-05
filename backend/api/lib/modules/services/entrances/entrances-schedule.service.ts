import EntranceScheduleModel from '../../schemas/entrances/entrances-schedule.schema';
import { IEntranceSchedule } from '../../models/entrances/entrances-schedule.model';
import { Types } from 'mongoose';
import logger from '../../../utils/logger';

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
  /**
   * Pobiera listę wszystkich reguł harmonogramu wejść posortowanych od najnowszych.
   *
   * @returns Promise<IEntranceSchedule[]>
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
   * @returns Promise<IEntranceSchedule> Utworzona reguła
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
   * @returns Promise<IEntranceSchedule | null> Zaktualizowana reguła lub null jeśli nie znaleziono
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
   * @returns Promise<boolean> True jeśli usunięto, false jeśli nie znaleziono lub błędny ID
   */
  public async deleteRule(id: string): Promise<boolean> {
    try {
      if (!Types.ObjectId.isValid(id)) {
        return false;
      }
      const result = await EntranceScheduleModel.deleteOne({ _id: new Types.ObjectId(id) });
      logger.info(`Deleted entrance schedule rule ${id}, deletedCount: ${result.deletedCount}`);
      return result.deletedCount > 0;
    } catch (error) {
      logger.error(`Error deleting entrance schedule rule ${id}:`, error);
      throw error;
    }
  }
}

export default EntrancesScheduleService;
