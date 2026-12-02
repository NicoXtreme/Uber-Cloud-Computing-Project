export type PaymentRepositoryErrorCode =
  | 'already_exists'
  | 'not_found'
  | 'invalid_relation'
  | 'validation_failed'
  | 'storage_failure';

export class PaymentRepositoryError extends Error {
  constructor(
    readonly code: PaymentRepositoryErrorCode,
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = 'PaymentRepositoryError';
  }
}
