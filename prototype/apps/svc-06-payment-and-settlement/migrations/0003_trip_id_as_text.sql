-- payment_orders.trip_id must accept the tripId shape produced by svc-04
-- (`trip_<rideRequestUuid>`), which is a prefixed string and not a bare UUID.
-- Keep the column as text while preserving the uniqueness constraint.

BEGIN;

ALTER TABLE payment_orders
  ALTER COLUMN trip_id TYPE text USING trip_id::text;

COMMIT;
