BEGIN;

CREATE TABLE driver_applications (
  id                   uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  driver_id            uuid        NOT NULL,
  vehicle_id           uuid        NOT NULL,
  identity_reference   text        NOT NULL,
  license_reference    text        NOT NULL,
  document_references  jsonb       NOT NULL DEFAULT '[]'::jsonb,
  status               text        NOT NULL DEFAULT 'pending',
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT driver_applications_driver_fk
    FOREIGN KEY (driver_id) REFERENCES drivers (id) ON DELETE RESTRICT,
  CONSTRAINT driver_applications_vehicle_fk
    FOREIGN KEY (vehicle_id) REFERENCES vehicles (id) ON DELETE RESTRICT,
  CONSTRAINT driver_applications_status_allowed
    CHECK (status IN ('pending', 'on_hold', 'approved', 'rejected')),
  CONSTRAINT driver_applications_identity_shape
    CHECK (char_length(identity_reference) BETWEEN 1 AND 128),
  CONSTRAINT driver_applications_license_shape
    CHECK (char_length(license_reference) BETWEEN 1 AND 128),
  CONSTRAINT driver_applications_documents_shape
    CHECK (jsonb_typeof(document_references) = 'array')
);

-- A driver may only have one non-terminal application at a time.
CREATE UNIQUE INDEX driver_applications_active_unique
  ON driver_applications (driver_id)
  WHERE status IN ('pending', 'on_hold');

CREATE INDEX driver_applications_driver_idx
  ON driver_applications (driver_id);

CREATE TABLE driver_application_events (
  id                 uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  application_id     uuid        NOT NULL,
  previous_status    text        NOT NULL,
  new_status         text        NOT NULL,
  actor_id           uuid        NOT NULL,
  actor_role         text        NOT NULL,
  reason             text,
  created_at         timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT driver_application_events_application_fk
    FOREIGN KEY (application_id) REFERENCES driver_applications (id) ON DELETE CASCADE,
  CONSTRAINT driver_application_events_actor_fk
    FOREIGN KEY (actor_id) REFERENCES users (id) ON DELETE RESTRICT,
  CONSTRAINT driver_application_events_previous_allowed
    CHECK (previous_status IN ('pending', 'on_hold', 'approved', 'rejected')),
  CONSTRAINT driver_application_events_new_allowed
    CHECK (new_status IN ('pending', 'on_hold', 'approved', 'rejected')),
  CONSTRAINT driver_application_events_actor_role_allowed
    CHECK (actor_role IN ('rider', 'driver', 'admin')),
  CONSTRAINT driver_application_events_reason_shape
    CHECK (reason IS NULL OR char_length(reason) BETWEEN 1 AND 1000)
);

CREATE INDEX driver_application_events_application_idx
  ON driver_application_events (application_id, created_at);

COMMIT;
