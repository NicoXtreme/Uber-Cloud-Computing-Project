export type PricingErrorCode = 'validation_failed' | 'not_found' | 'storage_failure';

export class PricingError extends Error {
  constructor(
    readonly code: PricingErrorCode,
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = 'PricingError';
  }
}