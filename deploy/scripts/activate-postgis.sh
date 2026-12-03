#!/usr/bin/env bash
# One-shot: open ECS Exec into the running svc-05 task and run
# CREATE EXTENSION IF NOT EXISTS postgis against the RDS instance.
# The task role already has read access to the RDS credentials secret.
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=/dev/null
set -a; source "${HERE}/../.env.deploy"; set +a

: "${ENV_NAME:?set ENV_NAME in deploy/.env.deploy}"

CLUSTER=$(aws ecs list-clusters \
  --query "clusterArns[?contains(@,'${ENV_NAME}-uber-cluster')]|[0]" --output text)

if [[ -z "${CLUSTER}" || "${CLUSTER}" == "None" ]]; then
  echo "Cluster ${ENV_NAME}-uber-cluster not found." >&2
  exit 1
fi

SERVICE="${ENV_NAME}-pricing-geo"
TASK=$(aws ecs list-tasks --cluster "${CLUSTER}" --service-name "${SERVICE}" \
  --desired-status RUNNING --query 'taskArns[0]' --output text)

if [[ -z "${TASK}" || "${TASK}" == "None" ]]; then
  echo "No running tasks found for ${SERVICE} in ${CLUSTER}." >&2
  exit 1
fi

echo "Opening ECS Exec on ${SERVICE} (${TASK})..."
aws ecs execute-command \
  --cluster "${CLUSTER}" \
  --task "${TASK}" \
  --container app \
  --interactive \
  --command "/bin/sh -c 'apk add --no-cache postgresql-client >/dev/null 2>&1 || true; psql \"postgresql://\$DB_USERNAME:\$DB_PASSWORD@\$DB_HOST:\$DB_PORT/\$DB_NAME\" -c \"CREATE EXTENSION IF NOT EXISTS postgis;\"'"
