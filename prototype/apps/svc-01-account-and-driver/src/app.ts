import express from 'express';
import type { Pool } from 'pg';
import { PostgresUserRepository } from './infrastructure/postgres-user-repository.js';
import { PostgresDriverRepository } from './infrastructure/postgres-driver-repository.js';
import { PostgresVehicleRepository } from './infrastructure/postgres-vehicle-repository.js';
import { PostgresDriverApplicationRepository } from './infrastructure/postgres-driver-application-repository.js';
import type { UserRepository } from './domain/user.js';
import type { DriverRepository } from './domain/driver.js';
import type { VehicleRepository } from './domain/vehicle.js';
import type { DriverApplicationRepository } from './domain/driver-application.js';
import type { TokenConfig } from './auth/jwt.js';
import { createAuthRouter, authPath } from './http/auth-routes.js';
import { createUserRouter, usersPath } from './http/user-routes.js';
import {
  createDriverApplicationRouter,
  driverApplicationPath,
} from './http/driver-application-routes.js';
import { createEligibilityRouter, eligibilityPath } from './http/eligibility-routes.js';
import { addAccountTrace, sendAccountError } from './http/errors.js';

const health = { service: 'svc-01', status: 'ok' };

export interface AppDependencies {
  readonly users: UserRepository;
  readonly tokens: TokenConfig;
  readonly drivers?: DriverRepository;
  readonly vehicles?: VehicleRepository;
  readonly applications?: DriverApplicationRepository;
  readonly checkReadiness?: () => Promise<boolean>;
  readonly now?: () => Date;
}

export function createApp(dependencies: AppDependencies) {
  const app = express();
  app.get('/health/live', (_request, response) => {
    response.json(health);
  });
  app.get('/health/ready', async (_request, response) => {
    try {
      if (await dependencies.checkReadiness?.()) {
        response.json(health);
        return;
      }
    } catch {
      // Dependency failures are reported without storage details.
    }
    response.status(503).json({ service: health.service, status: 'unavailable' });
  });
  app.use(addAccountTrace);
  app.use(authPath, createAuthRouter({
    users: dependencies.users,
    drivers: dependencies.drivers,
    tokens: dependencies.tokens,
    now: dependencies.now,
  }));
  app.use(usersPath, createUserRouter({ users: dependencies.users, tokens: dependencies.tokens }));
  if (dependencies.applications && dependencies.drivers && dependencies.vehicles) {
    app.use(
      driverApplicationPath,
      createDriverApplicationRouter({
        applications: dependencies.applications,
        drivers: dependencies.drivers,
        vehicles: dependencies.vehicles,
        tokens: dependencies.tokens,
      }),
    );
  }
  if (dependencies.drivers && dependencies.vehicles) {
    app.use(
      eligibilityPath,
      createEligibilityRouter({
        drivers: dependencies.drivers,
        vehicles: dependencies.vehicles,
        tokens: dependencies.tokens,
      }),
    );
  }
  app.use(sendAccountError);
  return app;
}

export function createPostgresBackedApp(pool: Pool, tokens: TokenConfig) {
  return createApp({
    users: new PostgresUserRepository(pool),
    drivers: new PostgresDriverRepository(pool),
    vehicles: new PostgresVehicleRepository(pool),
    applications: new PostgresDriverApplicationRepository(pool),
    tokens,
    checkReadiness: async () => {
      const { rows } = await pool.query<{ ready: boolean }>(
        `SELECT EXISTS (SELECT FROM pg_tables WHERE schemaname = current_schema() AND tablename = 'users') AS ready`,
      );
      return rows[0]?.ready === true;
    },
  });
}
