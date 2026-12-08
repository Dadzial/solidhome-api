import Controller from "../interfaces/controller.interface";
import { Router, Response, Request } from 'express';


class SecurityController implements Controller {
    /** Główna ścieżka bazowa dla tras bezpieczeństwa */
    public path = '/api/security';

    /** Router Express do rejestracji tras */
    public router = Router();

    /**
     * @constructor
     */
    constructor() {
        this.initializeRoutes();
    }

    /**
     * Inicjalizuje i rejestruje trasy kontrolera wraz z middleware'ami.
     * @returns {void}
     */
    private initializeRoutes(): void {

    }
}

export default SecurityController;