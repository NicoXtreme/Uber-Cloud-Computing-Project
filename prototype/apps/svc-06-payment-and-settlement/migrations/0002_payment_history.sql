BEGIN;

CREATE TABLE payment_events (
  id                  uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  payment_order_id    uuid        NOT NULL,
  event_type          text        NOT NULL,
  outcome             text,
  provider_reference  text,
  decline_reason      text,
  idempotency_key     text        NOT NULL,
  created_at          timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT payment_events_order_fk
    FOREIGN KEY (payment_order_id) REFERENCES payment_orders (id) ON DELETE CASCADE,
  CONSTRAINT payment_events_type_allowed
    CHECK (event_type IN ('charge', 'refund')),
  CONSTRAINT payment_events_outcome_allowed
    CHECK (outcome IS NULL OR outcome IN ('approved', 'declined', 'timeout')),
  CONSTRAINT payment_events_idempotency_shape
    CHECK (char_length(idempotency_key) BETWEEN 1 AND 128),
  CONSTRAINT payment_events_idempotency_unique
    UNIQUE (payment_order_id, event_type, idempotency_key)
);

CREATE INDEX payment_events_order_idx
  ON payment_events (payment_order_id, created_at);

COMMIT;
