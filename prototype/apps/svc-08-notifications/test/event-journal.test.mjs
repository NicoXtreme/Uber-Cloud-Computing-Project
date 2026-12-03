import assert from 'node:assert/strict';
import test from 'node:test';
import { InMemoryEventJournal } from '../dist/application/event-journal.js';

test('records events with normalized fields and increments size', () => {
  const journal = new InMemoryEventJournal();
  const entry = journal.record({
    type: 'PaymentCaptured', eventId: 'evt-1', correlationId: 'corr-1',
    occurredAt: '2026-12-03T10:00:00Z', source: 'svc-06',
    data: { paymentId: 'p-1' },
  });
  assert.equal(entry.type, 'PaymentCaptured');
  assert.equal(entry.correlationId, 'corr-1');
  assert.equal(entry.source, 'svc-06');
  assert.equal(journal.size, 1);
});

test('rejects events missing a type or eventId', () => {
  const journal = new InMemoryEventJournal();
  assert.equal(journal.record({ eventId: 'x' }), null);
  assert.equal(journal.record({ type: 'X' }), null);
  assert.equal(journal.size, 0);
});

test('list filters by type and correlationId', () => {
  const journal = new InMemoryEventJournal();
  journal.record({ type: 'RideMatched', eventId: 'a', correlationId: 'corr-1', source: 'svc-03' });
  journal.record({ type: 'PaymentCaptured', eventId: 'b', correlationId: 'corr-1', source: 'svc-06' });
  journal.record({ type: 'PaymentCaptured', eventId: 'c', correlationId: 'corr-2', source: 'svc-06' });

  assert.equal(journal.list({ correlationId: 'corr-1' }).length, 2);
  assert.equal(journal.list({ type: 'PaymentCaptured' }).length, 2);
  assert.equal(journal.list({ type: 'PaymentCaptured', correlationId: 'corr-1' }).length, 1);
  assert.equal(journal.list().length, 3);
});

test('clear drops stored events', () => {
  const journal = new InMemoryEventJournal();
  journal.record({ type: 'X', eventId: '1' });
  journal.clear();
  assert.equal(journal.size, 0);
});
