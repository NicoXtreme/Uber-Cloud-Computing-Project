export interface CompletedTripRecord {
  tripId: string;
  riderId: string;
  driverId: string;
  completedAt: string;
}

export interface CompletedTripStore {
  markCompleted(tripId: string, riderId: string, driverId: string): Promise<void>;
  isCompleted(tripId: string): Promise<boolean>;
  get(tripId: string): Promise<CompletedTripRecord | null>;
}

export class InMemoryCompletedTripStore implements CompletedTripStore {
  private readonly trips = new Map<string, CompletedTripRecord>();

  async markCompleted(tripId: string, riderId: string, driverId: string): Promise<void> {
    if (!this.trips.has(tripId)) {
      this.trips.set(tripId, { tripId, riderId, driverId, completedAt: new Date().toISOString() });
    }
  }

  async isCompleted(tripId: string): Promise<boolean> {
    return this.trips.has(tripId);
  }

  async get(tripId: string): Promise<CompletedTripRecord | null> {
    return this.trips.get(tripId) ?? null;
  }
}
