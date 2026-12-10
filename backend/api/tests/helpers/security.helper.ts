import SecurityModel from '../../lib/modules/schemas/security/security.schema';
import { DEFAULT_SECURITY_SENSORS } from '../../lib/modules/services/security/security.service';

export async function seedDefaultSecuritySensors(): Promise<void> {
  await SecurityModel.deleteMany({});
  for (const name of DEFAULT_SECURITY_SENSORS) {
    await SecurityModel.create({ name, state: 0, motionState: 0 });
  }
}
