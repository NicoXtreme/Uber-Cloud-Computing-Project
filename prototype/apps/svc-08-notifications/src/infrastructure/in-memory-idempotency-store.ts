/**
 * Local copy of the MessageIdempotencyStore interface from @uber-prototype/messaging.
 * Defined here to avoid a cross-package import that the Docker build stage cannot resolve.
 */
interface MessageIdempotencyStore {
  executeOnce(key: string, operation: () => Promise<void>): Promise<'executed' | 'duplicate'>;
}

export class InMemoryIdempotencyStore implements MessageIdempotencyStore {
  private readonly completed = new Set<string>();

  async executeOnce(key: string, operation: () => Promise<void>): Promise<'executed' | 'duplicate'> {
    if (this.completed.has(key)) {
      return 'duplicate';
    }
    await operation();
    this.completed.add(key);
    return 'executed';
  }

  clear(): void {
    this.completed.clear();
  }

  get size(): number {
    return this.completed.size;
  }
}
