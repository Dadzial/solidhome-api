import { Types } from 'mongoose';

/**
 * @interface IEntrance
 * @description Model danych reprezentujący pojedyncze wejście (brama lub drzwi) w systemie.
 * Definiuje strukturę typów TypeScript wykorzystywaną przez schemat Mongoose (EntranceSchema).
 */
export interface IEntrance {
    _id?: Types.ObjectId;
    name: string;
    state: number;
    updatedAt?: Date;
}
