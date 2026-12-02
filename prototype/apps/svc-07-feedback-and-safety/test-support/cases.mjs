import { CaseRepositoryError } from '../dist/domain/case-repository.js';

export function createMemoryCaseRepository() {
  const incidents = new Map();
  const tickets = new Map();

  return {
    incidents,
    tickets,
    async createIncident(incident) {
      if (incidents.has(incident.id)) {
        throw new CaseRepositoryError('conflict', 'The safety report already exists.');
      }
      incidents.set(incident.id, incident);
      return incident;
    },
    async getIncident(id) {
      return incidents.get(id) ?? null;
    },
    async updateIncident(incident, expectedStatus) {
      const current = incidents.get(incident.id);
      if (!current) throw new CaseRepositoryError('conflict', 'The safety report no longer exists.');
      if (current.status !== expectedStatus) {
        throw new CaseRepositoryError('conflict', 'The safety report changed before the update completed.');
      }
      incidents.set(incident.id, incident);
      return incident;
    },
    async createSupportTicket(ticket) {
      if (tickets.has(ticket.id)) {
        throw new CaseRepositoryError('conflict', 'The support ticket already exists.');
      }
      tickets.set(ticket.id, ticket);
      return ticket;
    },
    async getSupportTicket(id) {
      return tickets.get(id) ?? null;
    },
    async updateSupportTicket(ticket, expectedStatus) {
      const current = tickets.get(ticket.id);
      if (!current) throw new CaseRepositoryError('conflict', 'The support ticket no longer exists.');
      if (current.status !== expectedStatus) {
        throw new CaseRepositoryError('conflict', 'The support ticket changed before the update completed.');
      }
      tickets.set(ticket.id, ticket);
      return ticket;
    },
  };
}
