import SecurityHistoryModel from '../../schemas/security/security-history.schema';
import { ISecurityHistory } from '../../models/security/security-history.model';
import { Types } from 'mongoose';
import SseService from '../sse/sse.service';
import logger from '../../../utils/logger';

/**
 * @class SecurityHistoryService
 * @description Serwis odpowiedzialny za rejestrowanie, odczyt oraz rozgłaszanie przez SSE
 * historii zdarzeń systemu bezpieczeństwa.
 */
class SecurityHistoryService {
  /**
   * @constructor
   * @param sseService - Opcjonalny serwis odpowiedzialny za obsługę Server-Sent Events.
   */
  constructor(private sseService?: SseService) {}

  /**
   * Zapisuje nowe zdarzenie zmiany stanu czujnika bezpieczeństwa w dzienniku historii
   * oraz rozgłasza zaktualizowaną historię do aktywnych klientów SSE.
   *
   * @param name - Nazwa czujnika (np. 'motion_sensor').
   * @param state - Nowy zarejestrowany stan: 0 (wyłączony) lub 1 (włączony).
   * @param userId - Opcjonalny identyfikator użytkownika, który dokonał zmiany.
   * @returns {Promise<ISecurityHistory>} Utworzony wpis historii.
   * @throws Error w przypadku niepowodzenia zapisu do bazy danych.
   */
  public async addHistoryEntry(
    name: string,
    state: number,
    userId?: Types.ObjectId,
  ): Promise<ISecurityHistory> {
    try {
      const entry = await SecurityHistoryModel.create({
        name,
        state,
        userId,
      });
      logger.info(`Saved security history entry: ${name} -> state: ${state}`);
      await this.broadcastHistory();
      return entry;
    } catch (error) {
      logger.error(`Error saving security history entry for ${name}:`, error);
      throw error;
    }
  }

  /**
   * Pobiera zbiorczą historię zdarzeń bezpieczeństwa posortowaną od najnowszych zdarzeń.
   * Dołącza podstawowe dane użytkownika (userName, email), który wywołał dane zdarzenie.
   *
   * @param limit - Maksymalna liczba wpisów do pobrania (domyślnie: 40).
   * @returns {Promise<ISecurityHistory[]>} Lista wpisów historii.
   * @throws Error w przypadku błędu odczytu z bazy danych.
   */
  public async getHistory(limit: number = 40): Promise<ISecurityHistory[]> {
    try {
      return await SecurityHistoryModel.find()
        .sort({ createdAt: -1 })
        .limit(limit)
        .populate('userId', 'userName email')
        .lean();
    } catch (error) {
      logger.error('Error fetching security history:', error);
      throw error;
    }
  }

  /**
   * Usuwa wszystkie wpisy z historii zdarzeń bezpieczeństwa (reset dziennika).
   *
   * @returns {Promise<{ acknowledged: boolean; deletedCount: number }>} Wynik usunięcia dokumentów.
   * @throws Error w przypadku niepowodzenia operacji w bazie danych.
   */
  public async resetHistory(): Promise<{ acknowledged: boolean; deletedCount: number }> {
    try {
      const result = await SecurityHistoryModel.deleteMany({});
      logger.info('Successfully reset security history.');
      if (this.sseService && this.sseService.activeSessionsCount > 0) {
        this.sseService.broadcast('security', 'history_updated', []);
      }
      return result;
    } catch (error) {
      logger.error('Error resetting security history:', error);
      throw error;
    }
  }

  /**
   * Pobiera ostatnie 20 wpisów historii bezpieczeństwa i rozgłasza je przez SSE,
   * jeśli istnieje co najmniej jedna aktywna sesja SSE.
   *
   * @returns {Promise<void>}
   */
  private async broadcastHistory(): Promise<void> {
    if (!this.sseService || this.sseService.activeSessionsCount === 0) {
      return;
    }

    try {
      const history = await this.getHistory(20);
      this.sseService.broadcast('security', 'history_updated', history);
    } catch (error) {
      logger.error('Error broadcasting security history via SSE:', error);
    }
  }
}

export default SecurityHistoryService;
