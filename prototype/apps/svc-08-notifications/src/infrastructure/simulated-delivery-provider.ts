import type { DeliveryOutcome, DeliveryProvider } from '../application/deliver-notification.js';
import type { MessageLog } from '../domain/notifications.js';

export class SimulatedDeliveryProvider implements DeliveryProvider {
  constructor(private readonly outcomes: Readonly<Partial<Record<MessageLog['channel'], DeliveryOutcome>>> = {}) {}

  async deliver({ channel }: MessageLog): Promise<DeliveryOutcome> {
    return this.outcomes[channel] ?? 'delivered';
  }
}
