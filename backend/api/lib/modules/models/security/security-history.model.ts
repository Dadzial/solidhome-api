import { Types } from 'mongoose';

/**
 * @interface ISecurityHistory
 * @description Model danych reprezentujący pojedynczy wpis w dzienniku zdarzeń bezpieczeństwa.
 * Definiuje strukturę typów TypeScript wykorzystywaną przez schemat Mongoose (SecurityHistorySchema).
 */
export interface ISecurityHistory {
  _id?: Types.ObjectId;
  name: string;
  state: number;
  userId?: Types.ObjectId;
  createdAt?: Date;
}
