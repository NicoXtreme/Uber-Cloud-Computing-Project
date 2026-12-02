export type AccountRepositoryErrorCode =
  | 'already_exists'
  | 'not_found'
  | 'invalid_relation'
  | 'validation_failed'
  | 'storage_failure';

export class AccountRepositoryError extends Error {
  constructor(
    readonly code: AccountRepositoryErrorCode,
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = 'AccountRepositoryError';
  }
}
