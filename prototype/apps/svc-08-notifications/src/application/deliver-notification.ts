import { createMessage, NotificationError } from '../domain/notifications.js';
import type { MessageLog, NewMessage, NotificationPreferences, RecipientAccess } from '../domain/notifications.js';

export type DeliveryOutcome = Extract<MessageLog['status'], 'delivered' | 'failed'>;
export type DeliveryRequest = NewMessage & RecipientAccess;

export interface DeliveryProvider {
  deliver(message: MessageLog): Promise<DeliveryOutcome>;
}

type DeliveryDependencies = Readonly<{
  preferences: { get(access: RecipientAccess): Promise<NotificationPreferences> };
  logs: {
    create(access: RecipientAccess, input: NewMessage, now?: Date): Promise<MessageLog>;
    recordResult(access: RecipientAccess, id: string, revision: number, status: DeliveryOutcome): Promise<MessageLog>;
  };
  provider: DeliveryProvider;
}>;

type DeliveryResult =
  | Readonly<{ status: 'skipped'; notificationId: string; correlationId: string }>
  | Readonly<{ status: DeliveryOutcome; message: MessageLog }>;

export async function deliverNotification(
  request: DeliveryRequest,
  { preferences, logs, provider }: DeliveryDependencies,
): Promise<DeliveryResult> {
  const access = { recipientId: request.recipientId };
  const candidate = createMessage(access, request);
  if (candidate.type === 'Otp') {
    throw new NotificationError('invalid', 'OTP delivery is outside the simulated notification use case.');
  }
  const channels = await preferences.get(access);
  if (!channels[candidate.channel]) {
    return { status: 'skipped', notificationId: candidate.id, correlationId: candidate.correlationId };
  }

  // Conditional creation reserves this message ID before calling the provider.
  const pending = await logs.create(access, candidate, new Date(candidate.createdAt));
  let status: DeliveryOutcome = 'failed';
  try {
    if (await provider.deliver(pending) === 'delivered') status = 'delivered';
  } catch {
    // Provider details are deliberately excluded from the delivery outcome.
  }
  const message = await logs.recordResult(access, pending.id, pending.revision, status);
  return { status, message };
}
