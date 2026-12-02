import LightModel from '../../schemas/lights/lights.schema';
import { ILight } from '../../models/lights/lights.model';
import { Types } from 'mongoose';
import logger from '../../../utils/logger';
import MqttService from '../mqtt/mqtt.service';
import SseService from '../sse/sse.service';
import HardwareStatusService from '../hardware/hardware-status.service';
import LightsHistoryService from './lights-history.service';
import LightsEnergyService from './lights-energy.service';

/**
 * @const DEFAULT_LIGHTS
 * @description Domyślna lista punktów świetlnych w domu, mapowana 1:1 na wyjścia GPIO w SolidHome.c.
 */
export const DEFAULT_LIGHTS = [
  'living_room',
  'kitchen',
  'boiler_room',
  'bathroom',
  'hallway',
  'garage',
];

/**
 * @class LightsControlService
 * @description Serwis zarządzający aktualnym stanem punktów świetlnych w systemie SolidHome.
 * Odpowiada za synchronizację sprzętową z mikrokontrolerem NXP, obsługę włączników w aplikacji
 * oraz delegowanie zdarzeń przełączeń do serwisu historii i naliczania energii.
 */
class LightsControlService {
  /** Minimalny odstęp (w ms) pomiędzy kolejnymi publikacjami `lights/set` do mikrokontrolera. */
  private readonly mqttPublishIntervalMs = 80;

  /** Kolejka FIFO zadań publikacji MQTT zapobiegająca zalaniu bufora płytki przy przełączaniu wielu lamp naraz. */
  private mqttPublishQueue: Array<() => void> = [];

  /** Flaga informująca, czy okno czasowe kolejki MQTT jest aktywne. */
  private isProcessingMqttQueue = false;

  /**
   * @constructor
   * @param lightsHistoryService - Serwis odpowiedzialny za rejestrowanie historii zdarzeń przełączeń świateł.
   * @param lightsEnergyService - Opcjonalny serwis odpowiedzialny za naliczanie zużycia energii.
   * @param mqttService - Opcjonalny serwis odpowiedzialny za publikowanie zdarzeń MQTT do urządzeń zewnętrznych.
   * @param sseService - Opcjonalny serwis odpowiedzialny za obsługę Server-Sent Events.
   * @param boardStatusService - Opcjonalny serwis monitorujący status obecności fizycznej płytki mikrokontrolera.
   */
  constructor(
    private lightsHistoryService: LightsHistoryService,
    private lightsEnergyService?: LightsEnergyService,
    private mqttService?: MqttService,
    private sseService?: SseService,
    private boardStatusService?: HardwareStatusService,
  ) {
    this.initDefaultLights();
  }

  /**
   * Inicjalizuje domyślne punkty świetlne w bazie danych przy pierwszym starcie serwera.
   * Dzięki operatorowi $setOnInsert tworzy dokumenty ze stanem 0 tylko jeśli nie istnieją,
   * nie nadpisując włączonych świateł przy kolejnych restartach aplikacji.
   * @private
   */
  private async initDefaultLights(): Promise<void> {
    try {
      for (const name of DEFAULT_LIGHTS) {
        await LightModel.updateOne({ name }, { $setOnInsert: { state: 0 } }, { upsert: true });
      }
    } catch (error) {
      logger.error('Error initializing default lights:', error);
    }
  }

  /**
   * Pobiera pełną listę świateł dla interfejsu aplikacji użytkownika.
   *
   * @returns Promise<ILight[]>
   */
  public async sendLightsStatusToApps(): Promise<ILight[]> {
    return await LightModel.find().lean();
  }

  /**
   * Zmienia stan fizyczny światła (włącz/wyłącz).
   * Jeśli stan faktycznie uległ zmianie, aktualizuje dokument w bazie i automatycznie
   * rejestruje wpis w historii przez LightsHistoryService.
   *
   * @param name - Nazwa przełączanego światła (np. 'living_room').
   * @param newState - Nowy stan zasilania: 0 (wyłączone) lub 1 (włączone).
   * @param userId - Opcjonalny identyfikator zalogowanego użytkownika dokonującego zmiany.
   * @returns Promise<ILight> Zaktualizowany dokument światła.
   * @throws Error gdy światło o podanej nazwie nie istnieje w bazie.
   */
  public async updateLightState(
    name: string,
    newState: number,
    userId?: Types.ObjectId,
  ): Promise<ILight> {
    if (this.boardStatusService && !this.boardStatusService.isBoardOnline) {
      throw new Error('hardware_offline');
    }

    const light = await LightModel.findOne({ name });
    if (!light) {
      throw new Error(`Light with "${name}" not found`);
    }

    if (light.state !== newState) {
      light.state = newState;
      await light.save();

      await this.lightsHistoryService.addHistoryEntry(name, newState, userId);

      if (this.lightsEnergyService) {
        await this.lightsEnergyService.accumulateEnergyOnStateChange(name, newState);
      }

      if (this.mqttService) {
        this.enqueueLightMqttPublish(name, newState);
      }
      if (this.sseService) {
        this.sseService.broadcast('lights', 'light_updated', {
          name,
          state: newState,
        });
      }
    }
    return light;
  }

  /**
   * Kolejkuje publikację zmiany stanu lampy do brokera MQTT z zachowaniem odstępu między wiadomościami,
   * aby zapobiec gubieniu pakietów przez mikrokontroler podczas przełączania wielu lamp jednocześnie.
   *
   * @param name - Nazwa przełączanego światła.
   * @param state - Nowy stan zasilania (0 lub 1).
   * @returns {void}
   */
  private enqueueLightMqttPublish(name: string, state: number): void {
    this.mqttPublishQueue.push(() => {
      this.mqttService?.publish('lights/set', {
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
    * Jeśli kolejka jest pusta, ustawia flagę `isProcessingMqttQueue` na false.
   *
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

export default LightsControlService;
