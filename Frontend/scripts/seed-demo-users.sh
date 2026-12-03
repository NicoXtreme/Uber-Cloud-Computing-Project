#!/usr/bin/env bash
# Seeds the two demo accounts used in Frontend/README's walkthrough:
#
#   rider  : pasajero@pasajero.com    / pasajero123*
#   driver : conductor@conductor.com  / conductor123*  (seeded as approved)
#
# Requirements:
#   - Backend up (sudo -E docker compose --profile full up -d --wait from prototype/)
#   - Node 20+ available on PATH (used by seed-accounts.mjs)
#   - This script is idempotent: 409 on the rider register is a no-op,
#     and seed-accounts.mjs UPSERTs the driver row.
set -euo pipefail

API="${API:-http://localhost:5173/api/svc-01/v1/auth/register}"
RIDER_EMAIL="${RIDER_EMAIL:-pasajero@pasajero.com}"
RIDER_PASSWORD="${RIDER_PASSWORD:-pasajero123*}"
DRIVER_EMAIL="${DRIVER_EMAIL:-conductor@conductor.com}"
DRIVER_PASSWORD="${DRIVER_PASSWORD:-conductor123*}"

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${HERE}/../.." && pwd)"
SEED_DRIVER="${REPO_ROOT}/prototype/tools/demo/seed-accounts.mjs"

if [[ ! -f "${SEED_DRIVER}" ]]; then
  echo "cannot find ${SEED_DRIVER}" >&2
  exit 1
fi

echo "==> Registering rider ${RIDER_EMAIL}"
status=$(curl -sS -o /tmp/seed-rider.json -w '%{http_code}' \
  -X POST -H 'Content-Type: application/json' \
  --data "{\"email\":\"${RIDER_EMAIL}\",\"password\":\"${RIDER_PASSWORD}\",\"displayName\":\"Pasajero Demo\",\"role\":\"rider\"}" \
  "${API}")
if [[ "${status}" == "201" ]]; then
  echo "    rider created"
elif [[ "${status}" == "409" ]]; then
  echo "    rider already exists (ok)"
else
  echo "rider register returned ${status}:" >&2
  cat /tmp/seed-rider.json >&2
  exit 1
fi

echo "==> Seeding approved driver ${DRIVER_EMAIL}"
DEMO_DRIVER_EMAIL="${DRIVER_EMAIL}" \
DEMO_DRIVER_PASSWORD="${DRIVER_PASSWORD}" \
DEMO_DRIVER_PLATE="${DEMO_DRIVER_PLATE:-DEMO-COND}" \
  node "${SEED_DRIVER}"

echo
echo "Demo users ready. Log in at http://localhost:5173 with OTP 000000:"
echo "  rider  : ${RIDER_EMAIL} / ${RIDER_PASSWORD}"
echo "  driver : ${DRIVER_EMAIL} / ${DRIVER_PASSWORD}"
