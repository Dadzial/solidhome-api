import { Schema, model } from 'mongoose';
import { IEntranceSchedule } from '../../models/entrances/entrances-schedule.model';

/**
 * @const EntranceScheduleSchema
 * @property {String} name - Nazwa reguły harmonogramu (np. 'Nocne zamykanie bramy').
 * @property {Number[]} days - Dni tygodnia, w których reguła jest aktywna (0 - Poniedziałek, ..., 6 - Niedziela).
 * @property {String} startTime - Godzina rozpoczęcia w formacie 'HH:mm'.
 * @property {String} endTime - Godzina zakończenia w formacie 'HH:mm'.
 * @property {String[]} entrances - Lista wejść objętych regułą (np. ['garage_gate']).
 * @property {Boolean} active - Flaga określająca czy reguła jest włączona.
 * @property {Schema.Types.ObjectId} userId - Opcjonalny identyfikator użytkownika tworzącego regułę.
 * @description Schemat Mongoose reprezentujący regułę harmonogramu wejść w systemie SolidHome.
 */
const EntranceScheduleSchema = new Schema<IEntranceSchedule>(
  {
    name: { type: String, required: true, trim: true },
    days: { type: [Number], required: true, default: [] },
    startTime: { type: String, required: true },
    endTime: { type: String, required: true },
    entrances: { type: [String], required: true, default: [] },
    active: { type: Boolean, required: true, default: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: false },
  },
  {
    timestamps: true,
  },
);

export default model<IEntranceSchedule>('EntranceSchedule', EntranceScheduleSchema);
