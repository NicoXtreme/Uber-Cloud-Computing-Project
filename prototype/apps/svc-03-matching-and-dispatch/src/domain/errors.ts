export type DispatchErrorCode = 'validation_failed' | 'not_found' | 'conflict' | 'storage_failure';

export class DispatchError extends Error {
  constructor(readonly code: DispatchErrorCode, message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'DispatchError';
  }
}