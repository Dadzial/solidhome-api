import { Schema, model } from 'mongoose';
import { IEntrance } from '../../models/entrances/entrances.model';

/**
 * @const EntranceSchema
 * @property {String} name - Nazwa wejścia (bramy lub drzwi) w systemie musi być unikalna.
 * @property {Number} state - Stan wejścia, reprezentowany jako liczba całkowita (np. 0 - zamknięte, 1 - otwarte).
 * @property {Date} updatedAt - Czas ostatniej aktualizacji stanu wejścia generowany przez timestamps.
 * @description Schemat Mongoose reprezentujący dane wejścia w systemie SolidHome.
 */
const EntranceSchema = new Schema<IEntrance>(
  {
    name: { type: String, required: true, unique: true },
    state: { type: Number, required: true, enum: [0, 1], default: 0 },
  },
  {
    timestamps: { createdAt: false, updatedAt: true },
  },
);

export default model<IEntrance>('Entrance', EntranceSchema);
