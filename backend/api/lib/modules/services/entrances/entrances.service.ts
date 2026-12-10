import EntranceModel from '../../schemas/entrances/entrances.schema';
import { IEntrance } from '../../models/entrances/entrances.model';
import { Types } from 'mongoose';
import logger from '../../../utils/logger';
import MqttService from '../mqtt/mqtt.service';
import SseService from '../sse/sse.service';
import HardwareStatusService from '../hardware/hardware-status.service';
import EntrancesHistoryService from './entrances-history.service';

/**
 * @const DEFAULT_ENTRANCES
 * @description Domyślna lista wejść (bram i drzwi) w domu, mapowana 1:1 na kanały w `entrances.c`.
 */
export const DEFAULT_ENTRANCES = ['garage_gate'];

/**
 * @class EntrancesService
 * @description Serwis zarządzający aktualnym stanem bram i drzwi w systemie.
 * Odpowiada za synchronizację sprzętową z mikrokontrolerem NXP, obsługę sterowania w aplikacji
 * oraz delegowanie zdarzeń otwierania/zamykania do serwisu historii.
 */
class EntrancesService {
  /** Minimalny odstęp (w ms) pomiędzy kolejnymi publikacjami `entrances/set` do mikrokontrolera. */
  private readonly mqttPublishIntervalMs = 80;

  /** Kolejka FIFO zadań publikacji MQTT zapobiegająca zalaniu bufora płytki przy przełączaniu wielu wejść naraz. */
  private mqttPublishQueue: Array<() => void> = [];

  /** Flaga informująca, czy okno czasowe kolejki MQTT jest aktywne. */
  private isProcessingMqttQueue = false;

  /**
   * @constructor
   * @param entrancesHistoryService - Serwis odpowiedzialny za rejestrowanie historii zdarzeń otwierania i zamykania wejść.
   * @param mqttService - Opcjonalny serwis odpowiedzialny za publikowanie zdarzeń MQTT do urządzeń zewnętrznych.
   * @param sseService - Opcjonalny serwis odpowiedzialny za obsługę Server-Sent Events.
   * @param boardStatusService - Opcjonalny serwis monitorujący status obecności fizycznej płytki mikrokontrolera.
   */
  constructor(
    private entrancesHistoryService: EntrancesHistoryService,
    private mqttService?: MqttService,
    private sseService?: SseService,
    private boardStatusService?: HardwareStatusService,
  ) {
    this.initDefaultEntrances();
  }

  /**
   * Inicjalizuje domyślne wejścia w bazie danych przy pierwszym starcie serwera.
   * Dzięki operatorowi $setOnInsert tworzy dokumenty ze stanem 0 tylko jeśli nie istnieją,
   * nie nadpisując aktualnego stanu wejść przy kolejnych restartach aplikacji.
   * @returns {Promise<void>}
   */
  private async initDefaultEntrances(): Promise<void> {
    try {
      for (const name of DEFAULT_ENTRANCES) {
        await EntranceModel.updateOne({ name }, { $setOnInsert: { state: 0 } }, { upsert: true });
      }
    } catch (error) {
      logger.error('Error initializing default entrances:', error);
    }
  }

  /**
   * Pobiera pełną listę wejść dla interfejsu aplikacji klienckiej.
   *
   * @returns {Promise<IEntrance[]>}
   */
  public async sendEntrancesStatusToApps(): Promise<IEntrance[]> {
    return await EntranceModel.find().lean();
  }

  /**
   * Zmienia stan fizyczny wejścia (otwórz/zamknij).
   * Jeśli stan faktycznie uległ zmianie, aktualizuje dokument w bazie, rejestruje wpis
   * w historii przez EntrancesHistoryService oraz wysyła aktualizację przez MQTT i SSE.
   *
   * @param name - Nazwa przełączanego wejścia (np. 'garage_gate').
   * @param newState - Nowy stan wejścia: 0 (zamknięte) lub 1 (otwarte).
   * @param userId - Opcjonalny identyfikator zalogowanego użytkownika dokonującego zmiany.
   * @returns {Promise<IEntrance>} Zaktualizowany dokument wejścia.
   * @throws Error gdy wejście o podanej nazwie nie istnieje w bazie lub płytka jest offline.
   */
  public async updateEntranceState(
    name: string,
    newState: number,
    userId?: Types.ObjectId,
  ): Promise<IEntrance> {
    if (this.boardStatusService && !this.boardStatusService.isBoardOnline) {
      throw new Error('hardware_offline');
    }

    const entrance = await EntranceModel.findOne({ name });
    if (!entrance) {
      throw new Error(`Entrance with "${name}" not found`);
    }

    if (entrance.state !== newState) {
      entrance.state = newState;
      await entrance.save();

      await this.entrancesHistoryService.addHistoryEntry(name, newState, userId);

      if (this.mqttService) {
        this.enqueueEntranceMqttPublish(name, newState);
      }
      if (this.sseService) {
        this.sseService.broadcast('entrances', 'entrance_updated', {
          name,
          state: newState,
        });
      }
    }
    return entrance;
  }

  /**
   * Kolejkuje publikację zmiany stanu wejścia do brokera MQTT z zachowaniem odstępu między wiadomościami,
   * aby zapobiec gubieniu pakietów przez mikrokontroler przy przełączaniu wielu wejść jednocześnie.
   *
   * @param name - Nazwa przełączanego wejścia.
   * @param state - Nowy stan wejścia (0 lub 1).
   * @returns {void}
   */
  private enqueueEntranceMqttPublish(name: string, state: number): void {
    this.mqttPublishQueue.push(() => {
      this.mqttService?.publish('entrances/set', {
        name,
        state,
        [name]: state,
      });
    });

    if (!this.isProcessingMqttQueue) {
      this.processMqttQueue();
    }
  }

  /**
   * Przetwarza kolejne zadanie z kolejki publikacji MQTT i planuje następne z odstępem `mqttPublishIntervalMs`.
   * @returns {void}
   */
  private processMqttQueue(): void {
    const task = this.mqttPublishQueue.shift();
    if (!task) {
      this.isProcessingMqttQueue = false;
      return;
    }

    this.isProcessingMqttQueue = true;
    task();

    setTimeout(() => {
      if (this.mqttPublishQueue.length > 0) {
        this.processMqttQueue();
      } else {
        this.isProcessingMqttQueue = false;
      }
    }, this.mqttPublishIntervalMs);
  }
}

export default EntrancesService;
