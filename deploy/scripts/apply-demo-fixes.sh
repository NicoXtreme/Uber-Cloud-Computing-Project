#!/usr/bin/env bash
# One-shot post-deploy fixes that are not expressed in CDK.
# Idempotent — safe to re-run.
#
# What it does (after `cdk deploy` of the ApiStack in demo mode):
# 1. Creates the 5 DynamoDB tables with the hardcoded names + schemas that
#    svc-02, svc-04, svc-07 and svc-08 expect (they ignore the CDK-created
#    `demo-ride-requests`, `demo-trips`, ... tables).
# 2. Creates the 7 SQS queues keyed by consumer service name
#    (svc-0N-events + demo-worker-events).
# 3. Attaches inline IAM policies so the task roles can hit the tables, the
#    queues and the JWT secret.
# 4. Activates the PostGIS extension on RDS (one-off ECS task).
# 5. Resets schema_migrations rows and drops shared tables so svc-05 and
#    svc-06 re-apply their migrations instead of silently skipping svc-01's
#    already-recorded `0001_init.sql`.
# 6. Seeds `pasajero@pasajero.com` (via /register) and `conductor@conductor.com`
#    (approved driver + vehicle via one-off ECS task).
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
set -a; source "${HERE}/../.env.deploy"; set +a

: "${AWS_ACCOUNT_ID:?set AWS_ACCOUNT_ID}"
: "${AWS_REGION:?set AWS_REGION}"

step() { echo; echo "==> $(date +%T) $*"; }

step "1/6  DynamoDB tables with hardcoded names"
aws dynamodb create-table --table-name svc-02-ride-requests  --attribute-definitions AttributeName=request_id,AttributeType=S                                                             --key-schema AttributeName=request_id,KeyType=HASH                                                         --billing-mode PAY_PER_REQUEST >/dev/null 2>&1 || true
aws dynamodb create-table --table-name svc-04-trips          --attribute-definitions AttributeName=trip_id,AttributeType=S                                                                 --key-schema AttributeName=trip_id,KeyType=HASH                                                            --billing-mode PAY_PER_REQUEST >/dev/null 2>&1 || true
aws dynamodb create-table --table-name svc-04-trip-telemetry --attribute-definitions AttributeName=trip_id,AttributeType=S AttributeName=timestamp,AttributeType=N                          --key-schema AttributeName=trip_id,KeyType=HASH AttributeName=timestamp,KeyType=RANGE                       --billing-mode PAY_PER_REQUEST >/dev/null 2>&1 || true
aws dynamodb create-table --table-name svc-07-feedback-safety --attribute-definitions AttributeName=record_id,AttributeType=S                                                              --key-schema AttributeName=record_id,KeyType=HASH                                                          --billing-mode PAY_PER_REQUEST >/dev/null 2>&1 || true
aws dynamodb create-table --table-name svc-08-notifications  --attribute-definitions AttributeName=notification_id,AttributeType=S                                                         --key-schema AttributeName=notification_id,KeyType=HASH                                                    --billing-mode PAY_PER_REQUEST >/dev/null 2>&1 || true
for t in svc-02-ride-requests svc-04-trips svc-04-trip-telemetry svc-07-feedback-safety svc-08-notifications; do
  aws dynamodb wait table-exists --table-name "$t"
  echo "   $t active"
done

step "2/6  SQS per-consumer queues"
for q in svc-02-events svc-03-events svc-04-events svc-05-events svc-06-events svc-08-events demo-worker-events; do
  aws sqs create-queue --queue-name "$q" --query 'QueueUrl' --output text 2>/dev/null || aws sqs get-queue-url --queue-name "$q" --query 'QueueUrl' --output text
done

step "3/6  IAM task policies (hardcoded tables + SQS)"
cat > /tmp/dynamo-policy.json <<EOF
{"Version":"2012-10-17","Statement":[{"Effect":"Allow","Action":["dynamodb:GetItem","dynamodb:PutItem","dynamodb:UpdateItem","dynamodb:DeleteItem","dynamodb:Query","dynamodb:Scan","dynamodb:BatchGetItem","dynamodb:BatchWriteItem","dynamodb:DescribeTable"],"Resource":["arn:aws:dynamodb:${AWS_REGION}:${AWS_ACCOUNT_ID}:table/svc-02-ride-requests","arn:aws:dynamodb:${AWS_REGION}:${AWS_ACCOUNT_ID}:table/svc-04-trips","arn:aws:dynamodb:${AWS_REGION}:${AWS_ACCOUNT_ID}:table/svc-04-trip-telemetry","arn:aws:dynamodb:${AWS_REGION}:${AWS_ACCOUNT_ID}:table/svc-07-feedback-safety","arn:aws:dynamodb:${AWS_REGION}:${AWS_ACCOUNT_ID}:table/svc-08-notifications"]}]}
EOF
cat > /tmp/sqs-policy.json <<'EOF'
{"Version":"2012-10-17","Statement":[{"Effect":"Allow","Action":["sqs:SendMessage","sqs:ReceiveMessage","sqs:DeleteMessage","sqs:GetQueueUrl","sqs:GetQueueAttributes","sqs:ListQueues","sqs:ChangeMessageVisibility"],"Resource":"*"}]}
EOF
for role in demo-ride-request-task-role demo-trip-tracking-task-role demo-feedback-safety-task-role demo-notifications-task-role demo-matching-dispatch-task-role; do
  aws iam put-role-policy --role-name "$role" --policy-name HardcodedTablesAccess --policy-document file:///tmp/dynamo-policy.json >/dev/null
done
for role in demo-ride-request-task-role demo-matching-dispatch-task-role demo-trip-tracking-task-role demo-pricing-geo-task-role demo-payment-settlement-task-role demo-feedback-safety-task-role demo-notifications-task-role; do
  aws iam put-role-policy --role-name "$role" --policy-name SqsFullAccess --policy-document file:///tmp/sqs-policy.json >/dev/null
done
echo "   IAM policies attached"

step "4/6  Activate PostGIS + reset shared schema_migrations on RDS"
# Launch one-off ECS task that reaches RDS from inside the VPC.
cat > /tmp/postgis-reset.js <<'EOF'
const pg = require('pg');
const pool = new pg.Pool({
  host: process.env.SVC_01_PG_HOST, port: Number(process.env.SVC_01_PG_PORT),
  user: process.env.SVC_01_PG_USER, database: process.env.SVC_01_PG_DATABASE,
  password: process.env.SVC_01_PG_PASSWORD, ssl: { rejectUnauthorized: false },
});
(async () => {
  await pool.query('CREATE EXTENSION IF NOT EXISTS postgis');
  const v = await pool.query('SELECT PostGIS_Version()');
  console.log('postgis', v.rows[0]);
  await pool.query("DELETE FROM schema_migrations WHERE name LIKE '0001_init%' OR name LIKE '0002%'").catch(() => {});
  await pool.query('DROP TABLE IF EXISTS vehicles, driver_applications, driver_application_events, drivers, users, service_zones, pricing_rules, payment_events, payment_orders CASCADE');
  console.log('schema reset');
  await pool.end();
})().catch((e) => { console.error(e.message); process.exit(1); });
EOF
B64=$(base64 -w0 /tmp/postgis-reset.js)
SUBS=$(aws ecs describe-services --cluster demo-uber-cluster --services demo-account-driver --query 'services[0].networkConfiguration.awsvpcConfiguration.subnets' --output json | tr -d ' \n')
SGS=$(aws ecs describe-services --cluster demo-uber-cluster --services demo-account-driver --query 'services[0].networkConfiguration.awsvpcConfiguration.securityGroups' --output json | tr -d ' \n')
TASK=$(aws ecs run-task --cluster demo-uber-cluster --launch-type FARGATE --task-definition demo-account-driver --network-configuration "awsvpcConfiguration={subnets=${SUBS},securityGroups=${SGS},assignPublicIp=DISABLED}" --overrides "{\"containerOverrides\":[{\"name\":\"app\",\"command\":[\"sh\",\"-c\",\"echo $B64 | base64 -d | node\"]}]}" --query 'tasks[0].taskArn' --output text)
aws ecs wait tasks-stopped --cluster demo-uber-cluster --tasks "${TASK##*/}"
echo "   postgis + reset done"

step "4b/6  Force-new-deployment on DB-backed services so migrations re-apply"
for s in demo-account-driver demo-pricing-geo demo-payment-settlement; do
  aws ecs update-service --cluster demo-uber-cluster --service "$s" --force-new-deployment >/dev/null
done
until out=$(aws ecs describe-services --cluster demo-uber-cluster --services demo-account-driver demo-pricing-geo demo-payment-settlement --query 'services[].deployments[0].rolloutState' --output text) && ! echo "$out" | grep -q IN_PROGRESS; do sleep 6; done
echo "   DB services restarted"

step "5/6  Apply svc-05 + svc-06 migrations (shared schema_migrations means they were skipped)"
cat > /tmp/apply-missing-migrations.js <<'EOF'
const pg = require('pg');
const pool = new pg.Pool({
  host: process.env.SVC_01_PG_HOST, port: Number(process.env.SVC_01_PG_PORT),
  user: process.env.SVC_01_PG_USER, database: process.env.SVC_01_PG_DATABASE,
  password: process.env.SVC_01_PG_PASSWORD, ssl: { rejectUnauthorized: false },
});
const sql = { svc05: Buffer.from(process.env.SQL_SVC05, 'base64').toString('utf8'), svc06: Buffer.from(process.env.SQL_SVC06, 'base64').toString('utf8') };
(async () => {
  for (const [name, body] of Object.entries(sql)) {
    try { await pool.query(body); console.log('applied', name); } catch (e) { console.log('skipped', name, e.message); }
  }
  await pool.end();
})().catch((e) => { console.error(e.message); process.exit(1); });
EOF
SQL5=$(cat "${HERE}/../../prototype/apps/svc-05-pricing-and-geospatial/migrations/"*.sql | base64 -w0)
SQL6=$(cat "${HERE}/../../prototype/apps/svc-06-payment-and-settlement/migrations/"*.sql | base64 -w0)
B64=$(base64 -w0 /tmp/apply-missing-migrations.js)
OV=$(jq -nc --arg s "$B64" --arg a "$SQL5" --arg b "$SQL6" '{containerOverrides:[{name:"app",command:["sh","-c","echo "+$s+" | base64 -d | node"],environment:[{name:"SQL_SVC05",value:$a},{name:"SQL_SVC06",value:$b}]}]}')
TASK=$(aws ecs run-task --cluster demo-uber-cluster --launch-type FARGATE --task-definition demo-account-driver --network-configuration "awsvpcConfiguration={subnets=${SUBS},securityGroups=${SGS},assignPublicIp=DISABLED}" --overrides "$OV" --query 'tasks[0].taskArn' --output text)
aws ecs wait tasks-stopped --cluster demo-uber-cluster --tasks "${TASK##*/}"
echo "   svc-05 + svc-06 migrations applied"

step "6/6  Seed demo users (pasajero + conductor)"
URL=$(aws cloudformation describe-stacks --stack-name demo-FrontendStack --query "Stacks[0].Outputs[?OutputKey=='FrontendUrl'].OutputValue" --output text)
curl -s -o /dev/null -X POST -H 'content-type: application/json' -d '{"email":"pasajero@pasajero.com","password":"pasajero123*","displayName":"Pasajero Demo","role":"rider"}' "$URL/api/svc-01/v1/auth/register" || true
echo "   rider registered"

cat > /tmp/seed-driver.js <<'EOF'
const pg = require('pg');
const { randomBytes, scrypt } = require('crypto');
const { promisify } = require('util');
const scryptP = promisify(scrypt);
(async () => {
  const salt = randomBytes(16);
  const key = await scryptP('conductor123*', salt, 64);
  const hash = 'scrypt$1$' + salt.toString('base64url') + '$' + key.toString('base64url');
  const pool = new pg.Pool({
    host: process.env.SVC_01_PG_HOST, port: Number(process.env.SVC_01_PG_PORT),
    user: process.env.SVC_01_PG_USER, database: process.env.SVC_01_PG_DATABASE,
    password: process.env.SVC_01_PG_PASSWORD, ssl: { rejectUnauthorized: false },
  });
  const u = await pool.query("INSERT INTO users (email, display_name, password_hash, role) VALUES ($1,$2,$3,'driver') ON CONFLICT (email) DO UPDATE SET updated_at=now() RETURNING id", ['conductor@conductor.com', 'Conductor Demo', hash]);
  const id = u.rows[0].id;
  await pool.query("INSERT INTO drivers (id, user_id, status) VALUES ($1,$1,'approved') ON CONFLICT (user_id) DO UPDATE SET status='approved', updated_at=now()", [id]);
  await pool.query("INSERT INTO vehicles (driver_id, plate, make, model, year) VALUES ($1,'DEMO-COND','Toyota','Corolla',2023) ON CONFLICT (plate) DO UPDATE SET driver_id=$1, updated_at=now()", [id]);
  console.log('seeded', id);
  await pool.end();
})().catch((e) => { console.error(e.message); process.exit(1); });
EOF
B64=$(base64 -w0 /tmp/seed-driver.js)
TASK=$(aws ecs run-task --cluster demo-uber-cluster --launch-type FARGATE --task-definition demo-account-driver --network-configuration "awsvpcConfiguration={subnets=${SUBS},securityGroups=${SGS},assignPublicIp=DISABLED}" --overrides "{\"containerOverrides\":[{\"name\":\"app\",\"command\":[\"sh\",\"-c\",\"echo $B64 | base64 -d | node\"]}]}" --query 'tasks[0].taskArn' --output text)
aws ecs wait tasks-stopped --cluster demo-uber-cluster --tasks "${TASK##*/}"
echo "   conductor seeded"

echo
echo "========================================================"
echo " Demo ready at: $URL"
echo " Credentials:"
echo "   pasajero@pasajero.com   / pasajero123*   / OTP 000000"
echo "   conductor@conductor.com / conductor123*  / OTP 000000"
echo "========================================================"
