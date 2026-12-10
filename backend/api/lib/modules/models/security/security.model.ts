import { Types } from 'mongoose';

/**
 * @interface ISecuritySensor
 * @description Model danych reprezentujący pojedynczy czujnik lub element bezpieczeństwa w systemie.
 * Definiuje strukturę typów TypeScript wykorzystywaną przez schemat Mongoose (SecuritySchema).
 */
export interface ISecuritySensor {
  _id?: Types.ObjectId;
  name: string;
  state: number;
  motionState?: number;
  room?: string;
  updatedAt?: Date;
}
