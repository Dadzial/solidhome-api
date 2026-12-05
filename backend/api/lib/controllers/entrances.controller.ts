import Controller from '../interfaces/controller.interface';
import { Router, Request, Response } from 'express';
import { auth, AuthRequest } from '../middlewares/auth.middleware';
import { EntrancesLimiter } from '../middlewares/rate-limiter.middleware';
import EntrancesService from '../modules/services/entrances/entrances.service';
import EntrancesHistoryService from '../modules/services/entrances/entrances-history.service';
import EntrancesScheduleService from '../modules/services/entrances/entrances-schedule.service';
import Joi from 'joi';
import logger from '../utils/logger';
import { Types } from 'mongoose';

/**
 * @class EntrancesController
 * @implements Controller
 * @description Kontroler odpowiedzialny za obsługę bram i drzwi w systemie.
 * Udostępnia endpointy REST do odczytu stanu, sterowania wejściami, historii oraz harmonogramu.
 */
class EntrancesController implements Controller {
  /** Główna ścieżka bazowa dla tras wejść */
  public path = '/api/entrances';

  /** Router Express do rejestracji tras */
  public router = Router();

  /**
   * @constructor
   * @param entrancesService - Serwis odpowiedzialny za zarządzanie aktualnym stanem wejść w systemie.
   * @param entrancesHistoryService - Serwis odpowiedzialny za rejestrowanie historii zdarzeń otwierania i zamykania wejść.
   * @param entrancesScheduleService - Serwis odpowiedzialny za zarządzanie regułami harmonogramu wejść.
   */
  constructor(
    private entrancesService: EntrancesService,
    private entrancesHistoryService: EntrancesHistoryService,
    private entrancesScheduleService: EntrancesScheduleService,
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
      EntrancesLimiter,
      this.giveEntranceStatusToApp,
    );
    this.router.get(`${this.path}/history`, auth, EntrancesLimiter, this.getEntranceHistory);
    this.router.get(`${this.path}/rules`, auth, EntrancesLimiter, this.getScheduleRules);
    this.router.post(`${this.path}/rules`, auth, EntrancesLimiter, this.createScheduleRule);
    this.router.post(`${this.path}/update`, auth, EntrancesLimiter, this.updateEntrance);
    this.router.put(`${this.path}/rules/:id`, auth, EntrancesLimiter, this.updateRuleActiveStatus);
    this.router.delete(
      `${this.path}/history/reset`,
      auth,
      EntrancesLimiter,
      this.deleteEntranceHistory,
    );
    this.router.delete(`${this.path}/rules/:id`, auth, EntrancesLimiter, this.deleteScheduleRule);
  }

  /**
   * Zwraca aktualny stan wszystkich wejść dla interfejsu aplikacji klienckiej.
   * @route GET /api/entrances/status/app
   * @access Private (Wymaga tokenu JWT)
   * @param _req - Zapytanie Express
   * @param res - Odpowiedź z listą dokumentów wejść
   * @returns {Promise<void>}
   */
  private giveEntranceStatusToApp = async (_req: Request, res: Response): Promise<void> => {
    try {
      const status = await this.entrancesService.sendEntrancesStatusToApps();
      res.status(200).json(status);
    } catch (error) {
      logger.error('Error fetching entrances status for app', error);
      res.status(500).json({ message: error instanceof Error ? error.message : 'Unknown error' });
    }
  };

  /**
   * Obsługuje żądanie pobrania historii wejść.
   * @route GET /api/entrances/history
   * @access Private (Wymaga tokenu JWT)
   * @param req - Zapytanie Express
   * @param res - Odpowiedź Express z historią wejść lub komunikatem błędu
   * @returns {Promise<void>}
   */
  private getEntranceHistory = async (req: Request, res: Response): Promise<void> => {
    try {
      const limit = req.query.limit ? parseInt(req.query.limit as string, 10) : undefined;
      const history = await this.entrancesHistoryService.getHistory(limit);
      res.status(200).json(history);
    } catch (error) {
      logger.error('Error fetching entrances history', error);
      res.status(500).json({ message: error instanceof Error ? error.message : 'Unknown error' });
    }
  };

  /**
   * Pobiera wszystkie reguły harmonogramu dla wejść.
   * @route GET /api/entrances/rules
   * @access Private (Wymaga tokenu JWT)
   * @param _req - Zapytanie Express
   * @param res - Odpowiedź z tablicą reguł harmonogramu
   * @returns {Promise<void>}
   */
  private getScheduleRules = async (_req: Request, res: Response): Promise<void> => {
    try {
      const rules = await this.entrancesScheduleService.getRules();
      res.status(200).json(rules);
    } catch (error) {
      logger.error('Error fetching entrance schedule rules', error);
      res.status(500).json({ message: error instanceof Error ? error.message : 'Unknown error' });
    }
  };

  /**
   * Tworzy nową regułę harmonogramu dla wejść.
   * @route POST /api/entrances/rules
   * @access Private (Wymaga tokenu JWT)
   * @param req - Zapytanie Express z ciałem { name, days, startTime, endTime, entrances }
   * @param res - Odpowiedź ze statusem 201 i utworzoną regułą
   * @returns {Promise<void>}
   */
  private createScheduleRule = async (req: AuthRequest, res: Response): Promise<void> => {
    const schema = Joi.object({
      name: Joi.string().trim().min(1).max(100).required(),
      days: Joi.array().items(Joi.number().min(0).max(6)).min(1).required(),
      startTime: Joi.string().required(),
      endTime: Joi.string().required(),
      entrances: Joi.array().items(Joi.string()).default(['garage_gate']),
    });

    const { error, value } = schema.validate(req.body);

    if (error) {
      res.status(400).json({ message: error.details[0].message });
      return;
    }

    try {
      const userId = req.user?.userId ? new Types.ObjectId(req.user.userId) : undefined;
      const rule = await this.entrancesScheduleService.createRule({
        ...value,
        userId,
      });
      res.status(201).json(rule);
    } catch (error) {
      logger.error('Error creating entrance schedule rule', error);
      res.status(500).json({ message: error instanceof Error ? error.message : 'Unknown error' });
    }
  };

  /**
   * Obsługuje żądanie aktualizacji stanu wejścia.
   * @route POST /api/entrances/update
   * @access Private (Wymaga tokenu JWT)
   * @param req - Zapytanie Express zawierające { name: string, state: 0 | 1 }
   * @param res - Odpowiedź Express z zaktualizowanym obiektem wejścia lub komunikatem błędu
   * @returns {Promise<void>}
   */
  private updateEntrance = async (req: AuthRequest, res: Response): Promise<void> => {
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
      const updatedEntrance = await this.entrancesService.updateEntranceState(name, state, userId);
      res.status(200).json(updatedEntrance);
    } catch (error) {
      if (error instanceof Error && error.message === 'hardware_offline') {
        logger.warn(`Rejected entrance update for "${name}": hardware board is offline`);
        res.status(503).json({ message: 'Hardware board is offline' });
        return;
      }
      logger.error(`Error updating entrance state for "${name}"`, error);
      res.status(400).json({ message: error instanceof Error ? error.message : 'Unknown error' });
    }
  };

  /**
   * Włącza lub wyłącza aktywność wybranej reguły harmonogramu.
   * @route PUT /api/entrances/rules/:id
   * @access Private (Wymaga tokenu JWT)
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
      const updatedRule = await this.entrancesScheduleService.toggleRule(id, value.active);
      if (!updatedRule) {
        res.status(404).json({ message: 'Schedule rule not found' });
        return;
      }
      res.status(200).json(updatedRule);
    } catch (error) {
      logger.error(`Error updating entrance rule active status for ${id}`, error);
      res.status(500).json({ message: error instanceof Error ? error.message : 'Unknown error' });
    }
  };

  /**
   * Obsługuje żądanie usunięcia historii otwierania i zamykania wejść.
   * @route DELETE /api/entrances/history/reset
   * @access Private (Wymaga tokenu JWT)
   * @param _req - Zapytanie Express
   * @param res - Odpowiedź Express z potwierdzeniem wyczyszczenia historii
   * @returns {Promise<void>}
   */
  private deleteEntranceHistory = async (_req: Request, res: Response): Promise<void> => {
    try {
      const result = await this.entrancesHistoryService.resetHistory();
      res
        .status(200)
        .json({ message: 'History reset successfully', deletedCount: result.deletedCount });
    } catch (error) {
      logger.error('Error resetting entrances history', error);
      res.status(500).json({ message: error instanceof Error ? error.message : 'Unknown error' });
    }
  };

  /**
   * Usuwa regułę harmonogramu wejść.
   * @route DELETE /api/entrances/rules/:id
   * @access Private (Wymaga tokenu JWT)
   * @param req - Zapytanie Express z parametrem :id
   * @param res - Odpowiedź potwierdzająca usunięcie
   * @returns {Promise<void>}
   */
  private deleteScheduleRule = async (req: AuthRequest, res: Response): Promise<void> => {
    const { id } = req.params;

    if (!Types.ObjectId.isValid(id)) {
      res.status(400).json({ message: 'Invalid rule ID format' });
      return;
    }

    try {
      const success = await this.entrancesScheduleService.deleteRule(id);
      if (!success) {
        res.status(404).json({ message: 'Schedule rule not found' });
        return;
      }
      res.status(200).json({ message: 'Schedule rule deleted successfully' });
    } catch (error) {
      logger.error(`Error deleting entrance schedule rule ${id}`, error);
      res.status(500).json({ message: error instanceof Error ? error.message : 'Unknown error' });
    }
  };
}

export default EntrancesController;
