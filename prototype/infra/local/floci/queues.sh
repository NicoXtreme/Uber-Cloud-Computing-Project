set -eu

endpoint=${1:-http://floci:4566}
case "$endpoint" in
  http://floci:4566|http://127.0.0.1:4566|http://127.0.0.1:14566) ;;
  *) printf 'Expected a local Floci endpoint.\n' >&2; exit 1 ;;
esac

sqs() {
  aws --endpoint-url "$endpoint" --region us-east-1 --no-cli-pager sqs "$@"
}

for consumer in svc-01 svc-02 svc-03 svc-04 svc-05 svc-06 svc-07 svc-08 demo-worker; do
  dlq=$(sqs create-queue --queue-name "$consumer-dlq" --query QueueUrl --output text)
  arn=$(sqs get-queue-attributes --queue-url "$dlq" --attribute-names QueueArn --query Attributes.QueueArn --output text)
  queue=$(sqs create-queue --queue-name "$consumer-events" --query QueueUrl --output text)
  redrive=$(printf '{"VisibilityTimeout":"30","RedrivePolicy":"{\\"deadLetterTargetArn\\":\\"%s\\",\\"maxReceiveCount\\":3}"}' "$arn")
  sqs set-queue-attributes --queue-url "$queue" --attributes "$redrive"
  printf '%s: queue and DLQ configured.\n' "$consumer"
done
