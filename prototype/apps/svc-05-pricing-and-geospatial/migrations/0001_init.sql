BEGIN;

CREATE EXTENSION IF NOT EXISTS postgis;

CREATE TABLE service_zones (
  geofence_id      text        PRIMARY KEY,
  market_id        text        NOT NULL,
  surge_multiplier numeric(4,2) NOT NULL DEFAULT 1.00,
  geom             geometry(Polygon,4326) NOT NULL,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT service_zones_surge_range CHECK (surge_multiplier >= 1.00 AND surge_multiplier <= 10.00)
);

CREATE INDEX service_zones_geom_gix ON service_zones USING GIST (geom);
CREATE INDEX service_zones_market_idx ON service_zones (market_id);

CREATE TABLE pricing_rules (
  market_id             text        NOT NULL,
  service_type          text        NOT NULL,
  base_fare_minor       bigint      NOT NULL,
  per_kilometer_minor   bigint      NOT NULL,
  per_minute_minor      bigint      NOT NULL,
  currency              text        NOT NULL,
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (market_id, service_type),
  CONSTRAINT pricing_rules_service_type CHECK (service_type IN ('standard','premium','xl')),
  CONSTRAINT pricing_rules_amounts CHECK (base_fare_minor >= 0 AND per_kilometer_minor >= 0 AND per_minute_minor >= 0),
  CONSTRAINT pricing_rules_currency_shape CHECK (currency ~ '^[A-Z]{3}$')
);

INSERT INTO service_zones (geofence_id, market_id, surge_multiplier, geom)
VALUES (
  'gf_bogota_center',
  'mkt_bogota',
  1.20,
  ST_GeomFromText('POLYGON((-74.12 4.75,-74.02 4.75,-74.02 4.55,-74.12 4.55,-74.12 4.75))', 4326)
)
ON CONFLICT (geofence_id) DO NOTHING;

INSERT INTO pricing_rules (market_id, service_type, base_fare_minor, per_kilometer_minor, per_minute_minor, currency)
VALUES
  ('mkt_bogota','standard',450000,120000,2500,'COP'),
  ('mkt_bogota','premium',750000,180000,3500,'COP'),
  ('mkt_bogota','xl',950000,220000,4200,'COP')
ON CONFLICT (market_id, service_type) DO NOTHING;

COMMIT;