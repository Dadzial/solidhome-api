import { Schema, model } from 'mongoose';
import { ISecuritySchedule } from '../../models/security/security-schedule.model';

/**
 * @const SecurityScheduleSchema
 * @property {String} name - Nazwa reguły harmonogramu (np. 'Ochrona nocna').
 * @property {Number[]} days - Dni tygodnia, w których reguła jest aktywna (0 - Poniedziałek, ..., 6 - Niedziela).
 * @property {String} startTime - Godzina rozpoczęcia w formacie 'HH:mm'.
 * @property {String} endTime - Godzina zakończenia w formacie 'HH:mm'.
 * @property {String[]} sensors - Lista czujników objętych regułą (np. ['motion_sensor']).
 * @property {Boolean} active - Flaga określająca czy reguła jest włączona.
 * @property {Schema.Types.ObjectId} userId - Opcjonalny identyfikator użytkownika tworzącego regułę.
 * @description Schemat Mongoose reprezentujący regułę harmonogramu bezpieczeństwa w systemie.
 */
const SecurityScheduleSchema = new Schema<ISecuritySchedule>(
  {
    name: { type: String, required: true, trim: true },
    days: { type: [Number], required: true, default: [] },
    startTime: { type: String, required: true },
    endTime: { type: String, required: true },
    sensors: { type: [String], required: true, default: [] },
    active: { type: Boolean, required: true, default: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: false },
  },
  {
    timestamps: true,
  },
);

export default model<ISecuritySchedule>('SecuritySchedule', SecurityScheduleSchema);
