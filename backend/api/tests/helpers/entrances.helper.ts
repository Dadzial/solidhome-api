import EntranceModel from '../../lib/modules/schemas/entrances/entrances.schema';
import { DEFAULT_ENTRANCES } from '../../lib/modules/services/entrances/entrances.service';

/**
 * @function seedDefaultEntrances
 * Resetuje stan wejść w bazie MongoDB do wartości domyślnych (zamknięte).
 * @returns Promise<void> - Zwraca obietnicę, która rozwiązuje się po zakończeniu resetowania stanu wejść.
 */
export async function seedDefaultEntrances(): Promise<void> {
  for (const name of DEFAULT_ENTRANCES) {
    await EntranceModel.updateOne({ name }, { $set: { state: 0 } }, { upsert: true });
  }
}
