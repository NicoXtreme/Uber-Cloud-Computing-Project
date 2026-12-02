BEGIN;

CREATE TABLE users (
  id              uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  email           text        NOT NULL,
  display_name    text        NOT NULL,
  password_hash   text        NOT NULL,
  role            text        NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT users_email_unique       UNIQUE (email),
  CONSTRAINT users_role_allowed       CHECK (role IN ('rider', 'driver', 'admin')),
  CONSTRAINT users_email_shape        CHECK (position('@' in email) > 1 AND email = lower(email)),
  CONSTRAINT users_display_name_len   CHECK (char_length(display_name) BETWEEN 1 AND 1000)
);

CREATE TABLE drivers (
  id               uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id          uuid        NOT NULL,
  license_number   text,
  status           text        NOT NULL DEFAULT 'pending',
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT drivers_user_fk         FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE RESTRICT,
  CONSTRAINT drivers_user_unique     UNIQUE (user_id),
  CONSTRAINT drivers_license_unique  UNIQUE (license_number),
  CONSTRAINT drivers_status_allowed  CHECK (status IN ('pending', 'on_hold', 'approved', 'rejected'))
);

CREATE TABLE vehicles (
  id            uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  driver_id     uuid        NOT NULL,
  plate         text        NOT NULL,
  make          text        NOT NULL,
  model         text        NOT NULL,
  year          integer     NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT vehicles_driver_fk      FOREIGN KEY (driver_id) REFERENCES drivers (id) ON DELETE CASCADE,
  CONSTRAINT vehicles_plate_unique   UNIQUE (plate),
  CONSTRAINT vehicles_plate_shape    CHECK (plate = upper(plate) AND char_length(plate) BETWEEN 1 AND 20),
  CONSTRAINT vehicles_year_range     CHECK (year BETWEEN 1900 AND 2100)
);

CREATE INDEX vehicles_driver_idx ON vehicles (driver_id);

COMMIT;
