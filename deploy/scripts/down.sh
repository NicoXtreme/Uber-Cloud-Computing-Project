#!/usr/bin/env bash
# Tear down every demo stack in reverse dependency order. Buckets, ECR repos
# and DynamoDB tables were deployed with DESTROY policies so this is non-interactive.
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=/dev/null
set -a; source "${HERE}/../.env.deploy"; set +a

: "${ENV_NAME:?set ENV_NAME in deploy/.env.deploy}"

CDK="${HERE}/../../prototype/infra/cdk"

step() { echo; echo "==> $(date +%T) $*"; }

step "cdk destroy (Frontend first; CloudFront can take ~10 min)"
(cd "${CDK}" && npx cdk destroy \
  "${ENV_NAME}-FrontendStack" \
  "${ENV_NAME}-ApiStack" \
  "${ENV_NAME}-LoggingStack" \
  "${ENV_NAME}-DataStack" \
  "${ENV_NAME}-NetworkStack" \
  "${ENV_NAME}-IamStack" \
  --force)

step "Leftover check"
echo "Elastic IPs still allocated (should be empty):"
aws ec2 describe-addresses \
  --query "Addresses[?!AssociationId].AllocationId" --output text || true
echo "Log groups still around with ${ENV_NAME} prefix:"
aws logs describe-log-groups \
  --query "logGroups[?contains(logGroupName,'/${ENV_NAME}/')].logGroupName" --output text || true
echo "NAT Gateways still in 'available':"
aws ec2 describe-nat-gateways --filter Name=state,Values=available \
  --query 'NatGateways[].NatGatewayId' --output text || true

echo
echo "Destroy finished. Do NOT delete the CDKToolkit stack; it is reused."
