import Controller from '../interfaces/controller.interface';
import { Router, Response, Request } from 'express';
import { AuthRequest, auth } from '../middlewares/auth.middleware';
import { SecurityLimiter } from '../middlewares/rate-limiter.middleware';
import SecurityService from '../modules/services/security/security.service';
import SecurityHistoryService from '../modules/services/security/security-history.service';
import SecurityScheduleService from '../modules/services/security/security-schedule.service';
import Joi from 'joi';
import logger from '../utils/logger';
import { Types } from 'mongoose';

/**
 * @class SecurityController
 * @implements Controller
 * @description Kontroler odpowiedzialny za obsługę systemu bezpieczeństwa w systemie.
 * Udostępnia endpointy REST do odczytu stanu, sterowania czujnikami, historii oraz harmonogramu.
 */
class SecurityController implements Controller {
  /** Główna ścieżka bazowa dla tras bezpieczeństwa */
  public path = '/api/security';

  /** Router Express do rejestracji tras */
  public router = Router();

  /**
   * @constructor
   * @param securityService - Serwis odpowiedzialny za zarządzanie stanem czujników bezpieczeństwa.
   * @param securityHistoryService - Serwis odpowiedzialny za rejestrowanie historii zdarzeń bezpieczeństwa.
   * @param securityScheduleService - Serwis odpowiedzialny za zarządzanie regułami harmonogramu bezpieczeństwa.
   */
  constructor(
    private securityService: SecurityService,
    private securityHistoryService: SecurityHistoryService,
    private securityScheduleService: SecurityScheduleService,
  ) {
    this.initializeRoutes();
  }

  /**
   * Inicjalizuje i rejestruje trasy kontrolera wraz z middleware'ami.
   * @returns {void}
   */
  private initializeRoutes(): void {
    this.router.get(
      `${this.path}/status/app`,
      auth,
      SecurityLimiter,
      this.giveSecurityStatusToApp,
    );
    this.router.get(`${this.path}/history`, auth, SecurityLimiter, this.getSecurityHistory);
    this.router.get(`${this.path}/rules`, auth, SecurityLimiter, this.getSecurityRules);
    this.router.post(`${this.path}/rules`, auth, SecurityLimiter, this.createSecurityRule);
    this.router.post(`${this.path}/update`, auth, SecurityLimiter, this.updateSecurity);
    this.router.put(`${this.path}/rules/:id`, auth, SecurityLimiter, this.updateRuleActiveStatus);
    this.router.delete(
      `${this.path}/history/reset`,
      auth,
      SecurityLimiter,
      this.deleteSecurityHistory,
    );
    this.router.delete(`${this.path}/rules/:id`, auth, SecurityLimiter, this.deleteSecurityRule);
  }

  /**
   * Zwraca aktualny stan wszystkich czujników bezpieczeństwa dla interfejsu aplikacji klienckiej.
   * @route GET /api/security/status/app
   * @param _req - Zapytanie Express
   * @param res - Odpowiedź z listą dokumentów czujników bezpieczeństwa
   * @returns {Promise<void>}
   */
  private giveSecurityStatusToApp = async (_req: Request, res: Response): Promise<void> => {
    try {
      const status = await this.securityService.sendSecurityStatusToApps();
      res.status(200).json(status);
    } catch (error) {
      logger.error('Error fetching security status for app', error);
      res.status(500).json({ message: error instanceof Error ? error.message : 'Unknown error' });
    }
  };

  /**
   * Obsługuje żądanie pobrania historii zdarzeń bezpieczeństwa.
   * @route GET /api/security/history
   * @param req - Zapytanie Express
   * @param res - Odpowiedź Express z historią bezpieczeństwa lub komunikatem błędu
   * @returns {Promise<void>}
   */
  private getSecurityHistory = async (req: Request, res: Response): Promise<void> => {
    try {
      const limit = req.query.limit ? parseInt(req.query.limit as string, 10) : undefined;
      const history = await this.securityHistoryService.getHistory(limit);
      res.status(200).json(history);
    } catch (error) {
      logger.error('Error fetching security history', error);
      res.status(500).json({ message: error instanceof Error ? error.message : 'Unknown error' });
    }
  };

  /**
   * Pobiera wszystkie reguły harmonogramu bezpieczeństwa.
   * @route GET /api/security/rules
   * @param _req - Zapytanie Express
   * @param res - Odpowiedź z tablicą reguł harmonogramu
   * @returns {Promise<void>}
   */
  private getSecurityRules = async (_req: Request, res: Response): Promise<void> => {
    try {
      const rules = await this.securityScheduleService.getRules();
      res.status(200).json(rules);
    } catch (error) {
      logger.error('Error fetching security schedule rules', error);
      res.status(500).json({ message: error instanceof Error ? error.message : 'Unknown error' });
    }
  };

  /**
   * Tworzy nową regułę harmonogramu bezpieczeństwa.
   * @route POST /api/security/rules
   * @param req - Zapytanie Express z danymi { name, days, startTime, endTime, sensors }
   * @param res - Odpowiedź ze statusem 201 i utworzoną regułą
   * @returns {Promise<void>}
   */
  private createSecurityRule = async (req: AuthRequest, res: Response): Promise<void> => {
    const schema = Joi.object({
      name: Joi.string().trim().min(1).max(100).required(),
      days: Joi.array().items(Joi.number().min(0).max(6)).min(1).required(),
      startTime: Joi.string().required(),
      endTime: Joi.string().required(),
      sensors: Joi.array().items(Joi.string()).default(['motion_sensor']),
    });

    const { error, value } = schema.validate(req.body);

    if (error) {
      res.status(400).json({ message: error.details[0].message });
      return;
    }

    try {
      const userId = req.user?.userId ? new Types.ObjectId(req.user.userId) : undefined;
      const rule = await this.securityScheduleService.createRule({
        ...value,
        userId,
      });
      res.status(201).json(rule);
    } catch (error) {
      logger.error('Error creating security schedule rule', error);
      res.status(500).json({ message: error instanceof Error ? error.message : 'Unknown error' });
    }
  };

  /**
   * Obsługuje żądanie aktualizacji stanu czujnika bezpieczeństwa.
   * @route POST /api/security/update
   * @param req - Zapytanie Express zawierające { name: string, state: 0 | 1 }
   * @param res - Odpowiedź Express z zaktualizowanym obiektem lub komunikatem błędu
   * @returns {Promise<void>}
   */
  private updateSecurity = async (req: AuthRequest, res: Response): Promise<void> => {
    const schema = Joi.object({
      name: Joi.string().required(),
      state: Joi.number().valid(0, 1).required(),
    });

    const { error, value } = schema.validate(req.body);

    if (error) {
      res.status(400).json({ message: error.details[0].message });
      return;
    }

    const { name, state } = value;

    try {
      const userId = req.user?.userId ? new Types.ObjectId(req.user.userId) : undefined;
      const updatedSensor = await this.securityService.updateSecurityState(name, state, userId);
      res.status(200).json(updatedSensor);
    } catch (error) {
      if (error instanceof Error && error.message === 'hardware_offline') {
        logger.warn(`Rejected security update for "${name}": hardware board is offline`);
        res.status(503).json({ message: 'Hardware board is offline' });
        return;
      }
      logger.error(`Error updating security state for "${name}"`, error);
      res.status(400).json({ message: error instanceof Error ? error.message : 'Unknown error' });
    }
  };

  /**
   * Włącza lub wyłącza aktywność wybranej reguły harmonogramu bezpieczeństwa.
   * @route PUT /api/security/rules/:id
   * @param req - Zapytanie Express z parametrem :id i opcjonalnym ciałem { active?: boolean }
   * @param res - Odpowiedź ze zaktualizowaną regułą
   * @returns {Promise<void>}
   */
  private updateRuleActiveStatus = async (req: AuthRequest, res: Response): Promise<void> => {
    const { id } = req.params;

    if (!Types.ObjectId.isValid(id)) {
      res.status(400).json({ message: 'Invalid rule ID format' });
      return;
    }

    const schema = Joi.object({
      active: Joi.boolean().optional(),
    });

    const { error, value } = schema.validate(req.body);

    if (error) {
      res.status(400).json({ message: error.details[0].message });
      return;
    }

    try {
      const updatedRule = await this.securityScheduleService.toggleRule(id, value.active);
      if (!updatedRule) {
        res.status(404).json({ message: 'Schedule rule not found' });
        return;
      }
      res.status(200).json(updatedRule);
    } catch (error) {
      logger.error(`Error updating security rule active status for ${id}`, error);
      res.status(500).json({ message: error instanceof Error ? error.message : 'Unknown error' });
    }
  };

  /**
   * Obsługuje żądanie usunięcia historii zdarzeń bezpieczeństwa.
   * @route DELETE /api/security/history/reset
   * @param _req - Zapytanie Express
   * @param res - Odpowiedź Express z potwierdzeniem wyczyszczenia historii
   * @returns {Promise<void>}
   */
  private deleteSecurityHistory = async (_req: Request, res: Response): Promise<void> => {
    try {
      const result = await this.securityHistoryService.resetHistory();
      res
        .status(200)
        .json({ message: 'History reset successfully', deletedCount: result.deletedCount });
    } catch (error) {
      logger.error('Error resetting security history', error);
      res.status(500).json({ message: error instanceof Error ? error.message : 'Unknown error' });
    }
  };

  /**
   * Usuwa regułę harmonogramu bezpieczeństwa.
   * @route DELETE /api/security/rules/:id
   * @param req - Zapytanie Express z parametrem :id
   * @param res - Odpowiedź potwierdzająca usunięcie
   * @returns {Promise<void>}
   */
  private deleteSecurityRule = async (req: AuthRequest, res: Response): Promise<void> => {
    const { id } = req.params;

    if (!Types.ObjectId.isValid(id)) {
      res.status(400).json({ message: 'Invalid rule ID format' });
      return;
    }

    try {
      const success = await this.securityScheduleService.deleteRule(id);
      if (!success) {
        res.status(404).json({ message: 'Schedule rule not found' });
        return;
      }
      res.status(200).json({ message: 'Schedule rule deleted successfully' });
    } catch (error) {
      logger.error(`Error deleting security schedule rule ${id}`, error);
      res.status(500).json({ message: error instanceof Error ? error.message : 'Unknown error' });
    }
  };
}

export default SecurityController;
