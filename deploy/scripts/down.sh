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

step "Delete ad-hoc DynamoDB tables (not managed by CDK)"
for t in svc-02-ride-requests svc-04-trips svc-04-trip-telemetry svc-07-feedback-safety svc-08-notifications; do
  aws dynamodb delete-table --table-name "$t" >/dev/null 2>&1 && echo "   deleted $t" || echo "   skip $t"
done

step "Delete ad-hoc SQS queues (not managed by CDK)"
for q in svc-02-events svc-03-events svc-04-events svc-05-events svc-06-events svc-08-events demo-worker-events; do
  URL=$(aws sqs get-queue-url --queue-name "$q" --query 'QueueUrl' --output text 2>/dev/null || true)
  if [[ -n "${URL}" ]]; then aws sqs delete-queue --queue-url "$URL" && echo "   deleted $q"; fi
done

step "Detach ad-hoc inline IAM policies from task roles"
for role in demo-ride-request-task-role demo-matching-dispatch-task-role demo-trip-tracking-task-role demo-pricing-geo-task-role demo-payment-settlement-task-role demo-feedback-safety-task-role demo-notifications-task-role; do
  aws iam delete-role-policy --role-name "$role" --policy-name HardcodedTablesAccess 2>/dev/null || true
  aws iam delete-role-policy --role-name "$role" --policy-name SqsFullAccess 2>/dev/null || true
done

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
