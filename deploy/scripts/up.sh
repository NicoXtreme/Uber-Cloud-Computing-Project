#!/usr/bin/env bash
# One-shot deploy for the demo: CDK stacks + ECR images + Frontend upload.
# Assumes `cdk bootstrap` has already been run once for this (account, region).
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=/dev/null
set -a; source "${HERE}/../.env.deploy"; set +a

: "${ENV_NAME:?set ENV_NAME in deploy/.env.deploy}"

CDK="${HERE}/../../prototype/infra/cdk"

step() { echo; echo "==> $(date +%T) $*"; }

step "1/7 Build CDK"
(cd "${CDK}" && npm ci && npm run build)

step "2/7 Synth CDK"
(cd "${CDK}" && npx cdk synth > /dev/null)

step "3/7 Deploy ${ENV_NAME}-IamStack (creates ECR repos)"
(cd "${CDK}" && npx cdk deploy "${ENV_NAME}-IamStack" --require-approval never)

step "4/7 Build + push 8 service images to ECR"
"${HERE}/push-images.sh"

step "5/7 Deploy Network/Data/Logging/Api/Frontend (RDS and CloudFront are slow)"
(cd "${CDK}" && npx cdk deploy \
  "${ENV_NAME}-NetworkStack" \
  "${ENV_NAME}-DataStack" \
  "${ENV_NAME}-LoggingStack" \
  "${ENV_NAME}-ApiStack" \
  "${ENV_NAME}-FrontendStack" \
  --require-approval never \
  --concurrency 2)

step "6/7 Activate PostGIS on RDS (requires ECS Exec, see 06-up-despliegue.md)"
echo "    Run this ONCE manually after the first deploy (if svc-05 complains about missing postgis):"
echo "    ./deploy/scripts/activate-postgis.sh"

step "7/7 Build and sync Frontend"
"${HERE}/push-frontend.sh"

URL=$(aws cloudformation describe-stacks \
  --stack-name "${ENV_NAME}-FrontendStack" \
  --query "Stacks[0].Outputs[?OutputKey=='FrontendUrl'].OutputValue" \
  --output text)

echo
echo "===================================================="
echo " Demo URL: ${URL}"
echo "===================================================="
echo
echo "CloudFront can take 3-10 min to propagate the first time."
echo "Remember to run deploy/scripts/down.sh after the demo."
