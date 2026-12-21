import { Schema, model } from 'mongoose';
import { ISecurityHistory } from '../../models/security/security-history.model';

/**
 * @const SecurityHistorySchema
 * @property {String} name - Nazwa czujnika lub elementu bezpieczeństwa (np. 'motion_sensor').
 * @property { 0 | 1 } state - Zarejestrowany stan detekcji ruchu: 0 (brak ruchu) lub 1 (wykryto ruch).
 * @property {Schema.Types.ObjectId} userId - Opcjonalny identyfikator użytkownika, który dokonał zmiany.
 * @property {Date} createdAt - Dokładny czas wystąpienia zdarzenia generowany przez timestamps.
 * @description Schemat Mongoose reprezentujący dziennik zdarzeń systemu bezpieczeństwa.
 */
const SecurityHistorySchema = new Schema<ISecurityHistory>(
  {
    name: { type: String, required: true, index: true },
    state: { type: Number, required: true, enum: [0, 1] },
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: false },
  },
  {
    timestamps: { createdAt: true, updatedAt: false },
  },
);

export default model<ISecurityHistory>('SecurityHistory', SecurityHistorySchema);
