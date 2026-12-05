import { Schema, model } from 'mongoose';
import { IEntranceHistory } from '../../models/entrances/entrances-history.model';

/**
 * @const EntranceHistorySchema
 * @property {String} name - Nazwa wejścia (np. 'garage_gate').
 * @property { 0 | 1 } state - Zarejestrowany stan wejścia: 0 (zamknięte) lub 1 (otwarte).
 * @property {Schema.Types.ObjectId} userId - Opcjonalny identyfikator użytkownika, który dokonał zmiany (relacja do User).
 * @property {Date} createdAt - Dokładny czas wystąpienia zdarzenia generowany przez timestamps.
 * @description Schemat Mongoose reprezentujący dziennik zdarzeń (logi) otwierania i zamykania wejść w systemie.
 */
const EntranceHistorySchema = new Schema<IEntranceHistory>(
  {
    name: { type: String, required: true, index: true },
    state: { type: Number, required: true, enum: [0, 1] },
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: false },
  },
  {
    timestamps: { createdAt: true, updatedAt: false },
  },
);

export default model<IEntranceHistory>('EntranceHistory', EntranceHistorySchema);
