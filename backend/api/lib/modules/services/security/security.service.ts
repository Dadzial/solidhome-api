import SecurityModel from '../../schemas/security/security.schema';
import { ISecuritySensor } from '../../models/security/security.model';
import { Types } from 'mongoose';
import logger from '../../../utils/logger';
import MqttService from '../mqtt/mqtt.service';
import SseService from '../sse/sse.service';
import HardwareStatusService from '../hardware/hardware-status.service';
import SecurityHistoryService from './security-history.service';

/**
 * @const DEFAULT_SECURITY_SENSORS
 * @description Domyślna lista czujników i elementów bezpieczeństwa, mapowana 1:1 na `security.c`.
 */
export const DEFAULT_SECURITY_SENSORS = ['motion_sensor'];

/**
 * @const DEFAULT_SECURITY_ROOMS
 * @description Opcjonalne mapowanie domyślnych czujników bezpieczeństwa na pomieszczenia.
 */
export const DEFAULT_SECURITY_ROOMS: Record<string, string> = {
  motion_sensor: 'garage',
};

/**
 * @class SecurityService
 * @description Serwis zarządzający aktualnym stanem czujników bezpieczeństwa w systemie.
 * Odpowiada za synchronizację sprzętową z mikrokontrolerem NXP przez MQTT, obsługę sterowania
 * w aplikacji, odbiór zdarzeń detekcji ruchu oraz delegowanie zmian do serwisu historii.
 */
class SecurityService {
  /** Minimalny odstęp (w ms) pomiędzy kolejnymi publikacjami `security/set` do mikrokontrolera. */
  private readonly mqttPublishIntervalMs = 80;

  /** Kolejka FIFO zadań publikacji MQTT zapobiegająca zalaniu bufora płytki przy przełączaniu wielu czujników naraz. */
  private mqttPublishQueue: Array<() => void> = [];

  /** Flaga informująca, czy okno czasowe kolejki MQTT jest aktywne. */
  private isProcessingMqttQueue = false;

  /**
   * @constructor
   * @param securityHistoryService - Serwis odpowiedzialny za rejestrowanie historii zdarzeń bezpieczeństwa.
   * @param mqttService - Opcjonalny serwis odpowiedzialny za publikowanie i subskrybowanie zdarzeń MQTT.
   * @param sseService - Opcjonalny serwis odpowiedzialny za obsługę Server-Sent Events.
   * @param boardStatusService - Opcjonalny serwis monitorujący status obecności fizycznej płytki mikrokontrolera.
   */
  constructor(
    private securityHistoryService: SecurityHistoryService,
    private mqttService?: MqttService,
    private sseService?: SseService,
    private boardStatusService?: HardwareStatusService,
  ) {
    this.initDefaultSensors();
    this.initMqttSubscription();
  }

  /**
   * Inicjalizuje domyślne czujniki bezpieczeństwa w bazie danych przy pierwszym starcie serwera.
   */
  private async initDefaultSensors(): Promise<void> {
    try {
      for (const name of DEFAULT_SECURITY_SENSORS) {
        const room = DEFAULT_SECURITY_ROOMS[name];
        await SecurityModel.updateOne(
          { name },
          {
            $setOnInsert: { state: 0, motionState: 0 },
            ...(room ? { $set: { room } } : {}),
          },
          { upsert: true },
        );
      }
    } catch (error) {
      logger.error('Error initializing default security sensors:', error);
    }
  }

  /**
   * Subskrybuje komunikaty z mikrokontrolera na temacie `solidhome/api/security`
   * (np. `{"name":"motion_sensor","motion":1}`) i aktualizuje `motionState` w bazie oraz SSE.
   * @returns {void}
   */
  private initMqttSubscription(): void {
    if (!this.mqttService) {
      return;
    }

    this.mqttService.subscribe<{ name?: string; motion?: number }>('security', async (payload) => {
      try {
        if (!payload || typeof payload !== 'object') {
          return;
        }

        const { name, motion } = payload;
        if (typeof name !== 'string' || (motion !== 0 && motion !== 1)) {
          logger.warn('Invalid security payload from MQTT:', payload);
          return;
        }

        const sensor = await SecurityModel.findOne({ name });
        if (!sensor) {
          logger.warn(`Received MQTT security event for unknown sensor "${name}"`);
          return;
        }

        if (sensor.motionState !== motion) {
          sensor.motionState = motion;
          await sensor.save();

          if (this.sseService) {
            this.sseService.broadcast('security', 'security_updated', {
              name: sensor.name,
              state: sensor.state,
              motionState: sensor.motionState,
              ...(sensor.room ? { room: sensor.room } : {}),
            });
          }
        }
      } catch (error) {
        logger.error('Error processing security MQTT message:', error);
      }
    });
  }

  /**
   * Pobiera pełną listę czujników bezpieczeństwa dla interfejsu aplikacji klienckiej.
   *
   * @returns {Promise<ISecuritySensor[]>}
   */
  public async sendSecurityStatusToApps(): Promise<ISecuritySensor[]> {
    return await SecurityModel.find().lean();
  }

  /**
   * Zmienia stan aktywności (uzbrojenia) elementu bezpieczeństwa.
   * Jeśli stan uległ zmianie, aktualizuje dokument w bazie, rejestruje wpis w historii
   * oraz wysyła aktualizację przez MQTT (`security/set`) i SSE (`security:security_updated`).
   *
   * @param name - Nazwa przełączanego czujnika (np. 'motion_sensor').
   * @param newState - Nowy stan aktywności: 0 (wyłączony) lub 1 (włączony).
   * @param userId - Opcjonalny identyfikator zalogowanego użytkownika dokonującego zmiany.
   * @returns {Promise<ISecuritySensor>} Zaktualizowany dokument czujnika.
   * @throws Error gdy czujnik nie istnieje w bazie lub płytka jest offline.
   */
  public async updateSecurityState(
    name: string,
    newState: number,
    userId?: Types.ObjectId,
  ): Promise<ISecuritySensor> {
    if (this.boardStatusService && !this.boardStatusService.isBoardOnline) {
      throw new Error('hardware_offline');
    }

    const sensor = await SecurityModel.findOne({ name });
    if (!sensor) {
      throw new Error(`Security sensor with "${name}" not found`);
    }

    if (sensor.state !== newState) {
      sensor.state = newState;
      if (newState === 0) {
        sensor.motionState = 0;
      }
      await sensor.save();
      await this.securityHistoryService.addHistoryEntry(name, newState, userId);

      if (this.mqttService) {
        this.enqueueSecurityMqttPublish(name, newState);
      }
      if (this.sseService) {
        this.sseService.broadcast('security', 'security_updated', {
          name,
          state: newState,
          motionState: sensor.motionState ?? 0,
          ...(sensor.room ? { room: sensor.room } : {}),
        });
      }
    }
    return sensor;
  }

  /**
   * Kolejkuje publikację zmiany stanu czujnika do brokera MQTT z zachowaniem odstępu między wiadomościami.
   *
   * @param name - Nazwa przełączanego czujnika.
   * @param state - Nowy stan aktywności (0 lub 1).
   * @returns {void}
   */
  private enqueueSecurityMqttPublish(name: string, state: number): void {
    this.mqttPublishQueue.push(() => {
      this.mqttService?.publish('security/set', {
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
      this.processMqttQueue();
    }, this.mqttPublishIntervalMs);
  }
}

export default SecurityService;
