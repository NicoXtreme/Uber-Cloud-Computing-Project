BEGIN;

CREATE TABLE payment_orders (
  id            uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  trip_id       uuid        NOT NULL,
  amount_minor  bigint      NOT NULL,
  currency      text        NOT NULL,
  status        text        NOT NULL DEFAULT 'pending',
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT payment_orders_trip_unique     UNIQUE (trip_id),
  CONSTRAINT payment_orders_amount_range    CHECK (amount_minor >= 0),
  CONSTRAINT payment_orders_currency_shape  CHECK (currency ~ '^[A-Z]{3}$'),
  CONSTRAINT payment_orders_status_allowed  CHECK (status IN ('pending', 'authorized', 'captured', 'failed', 'refunded'))
);

COMMIT;
