ALTER TABLE payment_orders
  ALTER COLUMN trip_id TYPE text USING trip_id::text;
