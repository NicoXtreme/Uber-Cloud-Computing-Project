#!/usr/bin/env bash
# Build the Vite SPA and sync it to the FrontendStack bucket, then invalidate
# CloudFront so the new build is served immediately.
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=/dev/null
set -a; source "${HERE}/../.env.deploy"; set +a

: "${ENV_NAME:?set ENV_NAME in deploy/.env.deploy}"

FRONTEND="${HERE}/../../Frontend"

BUCKET=$(aws cloudformation describe-stacks \
  --stack-name "${ENV_NAME}-FrontendStack" \
  --query "Stacks[0].Outputs[?OutputKey=='FrontendBucketName'].OutputValue" \
  --output text)

DIST_ID=$(aws cloudformation describe-stacks \
  --stack-name "${ENV_NAME}-FrontendStack" \
  --query "Stacks[0].Outputs[?OutputKey=='DistributionId'].OutputValue" \
  --output text)

if [[ -z "${BUCKET}" || "${BUCKET}" == "None" ]]; then
  echo "FrontendBucketName output not found in ${ENV_NAME}-FrontendStack" >&2
  exit 1
fi

echo "==> Building Frontend (VITE_API_BASE=/api/v1)"
cd "${FRONTEND}"
echo "VITE_API_BASE=/api/v1" > .env.production
if [[ -f pnpm-lock.yaml ]]; then
  pnpm install --frozen-lockfile
  pnpm run build
else
  if [[ ! -d node_modules ]]; then npm install --no-audit --no-fund; fi
  npm run build
fi

echo "==> Syncing dist/ to s3://${BUCKET}/"
aws s3 sync dist/ "s3://${BUCKET}/" --delete

echo "==> Invalidating CloudFront distribution ${DIST_ID}"
aws cloudfront create-invalidation \
  --distribution-id "${DIST_ID}" \
  --paths '/*' \
  --query 'Invalidation.{Id:Id,Status:Status}' --output table

URL=$(aws cloudformation describe-stacks \
  --stack-name "${ENV_NAME}-FrontendStack" \
  --query "Stacks[0].Outputs[?OutputKey=='FrontendUrl'].OutputValue" \
  --output text)

echo
echo "Frontend published at: ${URL}"
