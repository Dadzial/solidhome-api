import { Types } from 'mongoose';

/**
 * @interface IEntranceSchedule
 * @description Model danych reprezentujący regułę harmonogramu dla wejść (Schedule Rule).
 * Definiuje strukturę typów TypeScript wykorzystywaną przez schemat Mongoose (EntranceScheduleSchema).
 */
export interface IEntranceSchedule {
    _id?: Types.ObjectId;
    name: string;
    days: number[];
    startTime: string;
    endTime: string;
    entrances: string[];
    active: boolean;
    userId?: Types.ObjectId;
    createdAt?: Date;
    updatedAt?: Date;
}
