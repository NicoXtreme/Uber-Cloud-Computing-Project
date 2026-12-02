import { Router } from 'express';
import type { Request } from 'express';
import { requireServiceToken } from '../auth/middleware.js';
import type { TokenConfig } from '../auth/jwt.js';
import type { DriverRepository } from '../domain/driver.js';
import type { VehicleRepository } from '../domain/vehicle.js';
import { AccountHttpError, type AccountResponse } from './errors.js';

export const eligibilityPath = '/v1';

export interface EligibilityRoutesDependencies {
  readonly drivers: DriverRepository;
  readonly vehicles: VehicleRepository;
  readonly tokens: TokenConfig;
}

export function createEligibilityRouter(deps: EligibilityRoutesDependencies): Router {
  const { drivers, vehicles, tokens } = deps;
  const router = Router();

  router.get(
    '/internal/drivers/:driverId/eligibility',
    requireServiceToken(tokens),
    async (request: Request, response: AccountResponse) => {
      const driverId = String(request.params.driverId);
      const driver = await drivers.findById(driverId);
      if (!driver) {
        throw new AccountHttpError(404);
      }
      const fleet = await vehicles.findByDriverId(driver.id);
      const eligible = driver.status === 'approved' && fleet.length > 0;
      response.status(200).json({ driverId: driver.id, eligible });
    },
  );

  return router;
}
