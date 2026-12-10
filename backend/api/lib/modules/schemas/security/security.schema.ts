import { Schema, model } from 'mongoose';
import { ISecuritySensor } from '../../models/security/security.model';

/**
 * @const SecuritySchema
 * @property {String} name - Unikalna nazwa czujnika lub elementu bezpieczeństwa (np. 'motion_sensor').
 * @property {Number} state - Stan aktywności czujnika: 0 (wyłączony) lub 1 (włączony/uzbrojony).
 * @property {Number} motionState - Ostatni stan detekcji z płytki: 0 (brak ruchu) lub 1 (wykryto ruch).
 * @property {String} room - Opcjonalna nazwa/klucz pomieszczenia, w którym znajduje się czujnik (np. 'garage').
 * @property {Date} updatedAt - Czas ostatniej aktualizacji generowany przez timestamps.
 * @description Schemat Mongoose reprezentujący stan czujników bezpieczeństwa w systemie.
 */
const SecuritySchema = new Schema<ISecuritySensor>(
  {
    name: { type: String, required: true, unique: true },
    state: { type: Number, required: true, enum: [0, 1], default: 0 },
    motionState: { type: Number, required: true, enum: [0, 1], default: 0 },
    room: { type: String, required: false },
  },
  {
    timestamps: { createdAt: false, updatedAt: true },
  },
);

export default model<ISecuritySensor>('Security', SecuritySchema);
