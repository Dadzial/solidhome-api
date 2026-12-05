import { Types } from 'mongoose';

/**
 * @interface IEntranceHistory
 * @description Model danych reprezentujący pojedynczy wpis w dzienniku zdarzeń otwierania i zamykania wejść.
 * Definiuje strukturę typów TypeScript wykorzystywaną przez schemat Mongoose (EntranceHistorySchema).
 */
export interface IEntranceHistory {
    _id?: Types.ObjectId;
    name: string;
    state: number;
    userId?: Types.ObjectId;
    createdAt?: Date;
}
