#!/usr/bin/env bash
# Build each service image and push it to its ECR repository.
# Requires IamStack to be deployed first so the repos exist.
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=/dev/null
set -a; source "${HERE}/../.env.deploy"; set +a

# Allow docker to run with or without sudo (on this host the socket is root-only).
DOCKER="${DOCKER_CMD:-$(if docker info >/dev/null 2>&1; then echo docker; else echo "sudo -n docker"; fi)}"

: "${AWS_ACCOUNT_ID:?set AWS_ACCOUNT_ID in deploy/.env.deploy}"
: "${AWS_REGION:?set AWS_REGION in deploy/.env.deploy}"
: "${ENV_NAME:?set ENV_NAME in deploy/.env.deploy}"
: "${IMAGE_TAG:=demo}"

REGISTRY="${AWS_ACCOUNT_ID}.dkr.ecr.${AWS_REGION}.amazonaws.com"
MONOREPO="${HERE}/../../prototype"

SERVICES=(
  "svc-01-account-and-driver:account-driver"
  "svc-02-ride-request:ride-request"
  "svc-03-matching-and-dispatch:matching-dispatch"
  "svc-04-trip-and-tracking:trip-tracking"
  "svc-05-pricing-and-geospatial:pricing-geo"
  "svc-06-payment-and-settlement:payment-settlement"
  "svc-07-feedback-and-safety:feedback-safety"
  "svc-08-notifications:notifications"
)

echo "==> ECR login to ${REGISTRY}"
aws ecr get-login-password --region "${AWS_REGION}" \
  | ${DOCKER} login --username AWS --password-stdin "${REGISTRY}"

cd "${MONOREPO}"

for entry in "${SERVICES[@]}"; do
  DIR="${entry%%:*}"
  REPO_NAME="${ENV_NAME}/${entry##*:}"
  IMAGE="${REGISTRY}/${REPO_NAME}:${IMAGE_TAG}"

  echo
  echo "==> Build ${DIR} -> ${IMAGE}"
  ${DOCKER} build \
    --platform linux/amd64 \
    -f "apps/${DIR}/Dockerfile" \
    -t "${IMAGE}" \
    .

  echo "==> Push ${IMAGE}"
  ${DOCKER} push "${IMAGE}"
done

echo
echo "All 8 images pushed to ${REGISTRY} with tag ${IMAGE_TAG}."
