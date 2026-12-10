import { Types } from 'mongoose';

/**
 * @interface ISecuritySchedule
 * @description Model danych reprezentujący regułę harmonogramu dla systemu bezpieczeństwa.
 * Definiuje strukturę typów TypeScript wykorzystywaną przez schemat Mongoose (SecurityScheduleSchema).
 */
export interface ISecuritySchedule {
  _id?: Types.ObjectId;
  name: string;
  days: number[];
  startTime: string;
  endTime: string;
  sensors: string[];
  active: boolean;
  userId?: Types.ObjectId;
  createdAt?: Date;
  updatedAt?: Date;
}
