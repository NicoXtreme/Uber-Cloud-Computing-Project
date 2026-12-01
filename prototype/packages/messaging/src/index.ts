export interface MessageDeliveryPolicy {
  visibilityTimeoutSeconds: number;
  maxReceiveCount: number;
  retryBaseDelaySeconds: number;
  retryMaximumDelaySeconds: number;
}

export const DEFAULT_MESSAGE_DELIVERY_POLICY: Readonly<MessageDeliveryPolicy> = Object.freeze({
  visibilityTimeoutSeconds: 30,
  maxReceiveCount: 3,
  retryBaseDelaySeconds: 5,
  retryMaximumDelaySeconds: 30,
});

export class InvalidMessageError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'InvalidMessageError';
  }
}

export interface MessageTransport {
  sendToDeadLetterQueue(queueUrl: string, body: string): Promise<void>;
  acknowledge(queueUrl: string, receiptHandle: string): Promise<void>;
  changeVisibility(queueUrl: string, receiptHandle: string, seconds: number): Promise<void>;
}

export interface MessageIdempotencyStore {
  executeOnce(key: string, operation: () => Promise<void>): Promise<'executed' | 'duplicate'>;
}

export interface MessageDelivery {
  body: string;
  receiptHandle: string;
  receiveCount: number;
}

export type MessageProcessingResult =
  | { status: 'processed' | 'duplicate' | 'dead_lettered' }
  | { status: 'retry_scheduled'; error: unknown; visibilityTimeoutSeconds: number };

export interface ProcessMessageOptions<T> {
  consumerId: string;
  queueUrl: string;
  deadLetterQueueUrl: string;
  delivery: MessageDelivery;
  transport: MessageTransport;
  idempotencyStore: MessageIdempotencyStore;
  parse: (body: string) => T;
  eventId: (message: T) => string;
  handle: (message: T) => Promise<void>;
  policy?: MessageDeliveryPolicy;
}

export function parseJsonMessage<T>(body: string, isMessage: (value: unknown) => value is T): T {
  let value: unknown;
  try {
    value = JSON.parse(body);
  } catch (error) {
    throw new InvalidMessageError('Message body is not valid JSON.', { cause: error });
  }

  if (!isMessage(value)) {
    throw new InvalidMessageError('Message body does not match the expected contract.');
  }
  return value;
}

export function createConsumerEventKey(consumerId: string, eventId: string): string {
  if (!consumerId.trim() || !eventId.trim()) {
    throw new TypeError('Consumer and event IDs must be non-empty strings.');
  }
  return JSON.stringify([consumerId, eventId]);
}

export function retryVisibilityTimeout(
  receiveCount: number,
  policy: MessageDeliveryPolicy = DEFAULT_MESSAGE_DELIVERY_POLICY,
): number {
  validatePolicy(policy);
  if (!Number.isSafeInteger(receiveCount) || receiveCount < 1) {
    throw new RangeError('Receive count must be a positive safe integer.');
  }

  let delay = policy.retryBaseDelaySeconds;
  for (let attempt = 1; attempt < receiveCount && delay < policy.retryMaximumDelaySeconds; attempt += 1) {
    delay = Math.min(delay * 2, policy.retryMaximumDelaySeconds);
  }
  return delay;
}

export async function processMessage<T>(options: ProcessMessageOptions<T>): Promise<MessageProcessingResult> {
  const policy = options.policy ?? DEFAULT_MESSAGE_DELIVERY_POLICY;
  validatePolicy(policy);
  if (!options.consumerId.trim()) {
    throw new TypeError('Consumer ID must be a non-empty string.');
  }
  if (!Number.isSafeInteger(options.delivery.receiveCount) || options.delivery.receiveCount < 1) {
    throw new RangeError('Receive count must be a positive safe integer.');
  }

  const deadLetter = async (): Promise<MessageProcessingResult> => {
    await options.transport.sendToDeadLetterQueue(options.deadLetterQueueUrl, options.delivery.body);
    await options.transport.acknowledge(options.queueUrl, options.delivery.receiptHandle);
    return { status: 'dead_lettered' };
  };

  let message: T;
  let key: string;
  try {
    message = options.parse(options.delivery.body);
    const eventId = options.eventId(message);
    if (typeof eventId !== 'string' || !eventId.trim()) {
      throw new InvalidMessageError('Message is missing a valid event ID.');
    }
    key = createConsumerEventKey(options.consumerId, eventId);
  } catch (error) {
    if (error instanceof InvalidMessageError) return deadLetter();
    throw error;
  }

  let idempotencyResult: 'executed' | 'duplicate';
  try {
    idempotencyResult = await options.idempotencyStore.executeOnce(key, () => options.handle(message));
  } catch (error) {
    if (error instanceof InvalidMessageError) return deadLetter();

    const visibilityTimeoutSeconds = retryVisibilityTimeout(options.delivery.receiveCount, policy);
    await options.transport.changeVisibility(
      options.queueUrl,
      options.delivery.receiptHandle,
      visibilityTimeoutSeconds,
    );
    return { status: 'retry_scheduled', error, visibilityTimeoutSeconds };
  }

  await options.transport.acknowledge(options.queueUrl, options.delivery.receiptHandle);
  return { status: idempotencyResult === 'duplicate' ? 'duplicate' : 'processed' };
}

function validatePolicy(policy: MessageDeliveryPolicy): void {
  const { visibilityTimeoutSeconds, maxReceiveCount, retryBaseDelaySeconds, retryMaximumDelaySeconds } = policy;
  if (!Number.isSafeInteger(visibilityTimeoutSeconds) || visibilityTimeoutSeconds < 1 || visibilityTimeoutSeconds > 43_200) {
    throw new RangeError('Visibility timeout must be between 1 and 43200 seconds.');
  }
  if (!Number.isSafeInteger(maxReceiveCount) || maxReceiveCount < 1 || maxReceiveCount > 1_000) {
    throw new RangeError('Maximum receive count must be between 1 and 1000.');
  }
  if (!Number.isSafeInteger(retryBaseDelaySeconds) || retryBaseDelaySeconds < 1 ||
      !Number.isSafeInteger(retryMaximumDelaySeconds) ||
      retryMaximumDelaySeconds < retryBaseDelaySeconds ||
      retryMaximumDelaySeconds > visibilityTimeoutSeconds) {
    throw new RangeError('Retry delays must be positive and no greater than the visibility timeout.');
  }
}
