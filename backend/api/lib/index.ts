import App from './app';
import HealthController from './controllers/health.controller';
import UserController from './controllers/user.controller';
import LightsController from './controllers/lights.controller';
import AirController from './controllers/air.controller';
import WeatherController from './controllers/weather.controller';
import EventController from './controllers/events.controller';
import DocController from './controllers/doc.controller';
import HardwareController from './controllers/hardware.controller';
import EntrancesController from './controllers/entrances.controller';
import SecurityController from "./controllers/security.controller";
import UserService from './modules/services/user/user.service';
import TokenService from './modules/services/user/token.service';
import PasswordService from './modules/services/user/password.service';
import EmailService from './modules/services/user/email.service';
import ResetCodeService from './modules/services/user/reset-code.service';
import Controller from './interfaces/controller.interface';
import LightsControlService from './modules/services/lights/lights-control.service';
import LightsHistoryService from './modules/services/lights/lights-history.service';
import LightsEnergyService from './modules/services/lights/lights-energy.service';
import LightsScheduleService from './modules/services/lights/lights-schedule.service';
import LightsScenesService from './modules/services/lights/lights-scenes.service';
import MqttService from './modules/services/mqtt/mqtt.service';
import SseService from './modules/services/sse/sse.service';
import HardwareStatusService from './modules/services/hardware/hardware-status.service';
import AirService from './modules/services/air/air.service';
import WeatherService from './modules/services/air/weather.service';
import EntrancesService from './modules/services/entrances/entrances.service';
import EntrancesHistoryService from './modules/services/entrances/entrances-history.service';
import EntrancesScheduleService from './modules/services/entrances/entrances-schedule.service';
import SecurityService from './modules/services/security/security.service';
import SecurityHistoryService from './modules/services/security/security-history.service';
import SecurityScheduleService from './modules/services/security/security-schedule.service';

/**
 * Fabryka inicjalizująca instancje serwisów oraz wstrzykująca je jako zależności do kontrolerów.
 *
 * @returns {Controller[]} Tablica skonfigurowanych kontrolerów aplikacji implementujących interfejs Controller.
 */
function createControllers(): Controller[] {
  const userService = new UserService();
  const tokenService = new TokenService();
  const passwordService = new PasswordService();
  const emailService = new EmailService();
  const resetCodeService = new ResetCodeService();
  const mqttService = new MqttService();
  const sseService = new SseService();
  const lightsHistoryService = new LightsHistoryService(sseService);
  const lightsEnergyService = new LightsEnergyService(sseService);
  const lightsScenesService = new LightsScenesService(sseService);
  const hardwareStatusService = new HardwareStatusService(mqttService, sseService);
  const lightsService = new LightsControlService(
    lightsHistoryService,
    lightsEnergyService,
    mqttService,
    sseService,
    hardwareStatusService,
  );
  const lightsScheduleService = new LightsScheduleService(lightsService, sseService);
  const airService = new AirService(mqttService, sseService);
  const weatherService = new WeatherService(sseService);
  const entrancesHistoryService = new EntrancesHistoryService(sseService);
  const entrancesService = new EntrancesService(
    entrancesHistoryService,
    mqttService,
    sseService,
    hardwareStatusService,
  );
  const entrancesScheduleService = new EntrancesScheduleService(entrancesService, sseService);
  const securityHistoryService = new SecurityHistoryService(sseService);
  const securityService = new SecurityService(
    securityHistoryService,
    mqttService,
    sseService,
    hardwareStatusService,
  );
  const securityScheduleService = new SecurityScheduleService(securityService, sseService);

  return [
    new LightsController(
      lightsService,
      lightsHistoryService,
      lightsEnergyService,
      lightsScheduleService,
      lightsScenesService,
    ),
    new SecurityController(securityService, securityHistoryService, securityScheduleService),
    new EntrancesController(entrancesService, entrancesHistoryService, entrancesScheduleService),
    new EventController(sseService),
    new HealthController(),
    new DocController(),
    new HardwareController(hardwareStatusService),
    new AirController(airService),
    new WeatherController(weatherService),
    new UserController(userService, tokenService, passwordService, emailService, resetCodeService),
  ];
}

/**
 * Główna instancja aplikacji serwera SolidHome API.
 */
const app = new App();

/**
 * Lista zarejestrowanych kontrolerów aplikacji.
 */
const controllers = createControllers();

controllers.forEach((controller) => {
  app.app.use('/', controller.router);
});

app.listen();
