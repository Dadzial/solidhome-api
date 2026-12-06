import EntranceHistoryModel from '../../schemas/entrances/entrances-history.schema';
import { IEntranceHistory } from '../../models/entrances/entrances-history.model';
import { Types } from 'mongoose';
import SseService from '../sse/sse.service';
import logger from '../../../utils/logger';

/**
 * @class EntrancesHistoryService
 * @description Serwis odpowiedzialny za rejestrowanie, odczyt oraz rozgłaszanie przez SSE
 * historii zdarzeń (logów) otwierania i zamykania wejść w systemie.
 */
class EntrancesHistoryService {
  /**
   * @constructor
   * @param sseService - Opcjonalny serwis odpowiedzialny za obsługę Server-Sent Events.
   */
  constructor(private sseService?: SseService) {}

  /**
   * Zapisuje nowe zdarzenie zmiany stanu wejścia w dzienniku historii
   * oraz rozgłasza zaktualizowaną historię do aktywnych klientów SSE.
   *
   * @param name - Nazwa wejścia (np. 'garage_gate').
   * @param state - Nowy zarejestrowany stan wejścia: 0 (zamknięte) lub 1 (otwarte).
   * @param userId - Opcjonalny identyfikator użytkownika, który dokonał zmiany.
   * @returns {Promise<IEntranceHistory>} Utworzony wpis historii.
   * @throws Error w przypadku niepowodzenia zapisu do bazy danych.
   */
  public async addHistoryEntry(
    name: string,
    state: number,
    userId?: Types.ObjectId,
  ): Promise<IEntranceHistory> {
    try {
      const entry = await EntranceHistoryModel.create({
        name,
        state,
        userId,
      });
      logger.info(`Saved history entry: ${name} -> state: ${state}`);
      await this.broadcastHistory();
      return entry;
    } catch (error) {
      logger.error(`Error saving history entry for ${name}:`, error);
      throw error;
    }
  }

  /**
   * Pobiera zbiorczą historię zmian stanu wejść posortowaną od najnowszych zdarzeń.
   * Dołącza podstawowe dane użytkownika (userName, email), który wywołał dane zdarzenie.
   *
   * @param limit - Maksymalna liczba wpisów do pobrania (domyślnie: 40).
   * @returns {Promise<IEntranceHistory[]>} Lista wpisów historii.
   * @throws Error w przypadku błędu odczytu z bazy danych.
   */
  public async getHistory(limit: number = 40): Promise<IEntranceHistory[]> {
    try {
      return await EntranceHistoryModel.find()
        .sort({ createdAt: -1 })
        .limit(limit)
        .populate('userId', 'userName email')
        .lean();
    } catch (error) {
      logger.error('Error fetching entrances history:', error);
      throw error;
    }
  }

  /**
   * Usuwa wszystkie wpisy z historii zdarzeń wejść (reset dziennika).
   *
   * @returns {Promise<{ acknowledged: boolean; deletedCount: number }>} Wynik usunięcia dokumentów.
   * @throws Error w przypadku niepowodzenia operacji w bazie danych.
   */
  public async resetHistory(): Promise<{ acknowledged: boolean; deletedCount: number }> {
    try {
      const result = await EntranceHistoryModel.deleteMany({});
      logger.info('Successfully reset entrances history.');
      if (this.sseService && this.sseService.activeSessionsCount > 0) {
        this.sseService.broadcast('entrances', 'history_updated', []);
      }
      return result;
    } catch (error) {
      logger.error('Error resetting entrances history:', error);
      throw error;
    }
  }

  /**
   * Pobiera ostatnie 20 wpisów historii wejść i rozgłasza je przez SSE,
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
      this.sseService.broadcast('entrances', 'history_updated', history);
    } catch (error) {
      logger.error('Error broadcasting entrances history via SSE:', error);
    }
  }
}

export default EntrancesHistoryService;
