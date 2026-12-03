import type { MessageIdempotencyStore } from '../../../../packages/messaging/dist/index.js';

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
