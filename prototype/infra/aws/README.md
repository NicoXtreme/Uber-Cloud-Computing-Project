# AWS Delivery Workflow

Manual, disabled-by-default GitHub Actions workflow that validates the CDK app
offline and provides a gated hook for a future AWS deployment.

- Workflow file: [`.github/workflows/aws-delivery.yml`](../../../.github/workflows/aws-delivery.yml)
- CDK app: [`prototype/infra/cdk/`](../cdk/)

## Status in Delivery 4

Scope for Delivery 4 is **local only**. The AWS deployment path is
intentionally **not executed** in this delivery:

- Validation (`cdk synth` + template assertions) runs on every manual trigger.
- The `deploy` job is gated and even when all preconditions pass it only logs a
  warning — the actual `cdk deploy` call is commented out.
- No AWS resources are created by this workflow in Delivery 4.

This satisfies the acceptance criteria for issue #54:

- The default flow validates only.
- A manual run with `enable_deploy=false` (the default) skips the deploy job.
- A manual run with `enable_deploy=true` without secrets fails fast before any
  deploy step, so nothing is pushed to AWS.

## How to run the workflow (Delivery 4)

1. Open **Actions → AWS Delivery (manual, disabled) → Run workflow** in GitHub.
2. Leave `enable_deploy` unchecked.
3. Pick any `environment` (the deploy job is skipped anyway).
4. Click **Run workflow**.

The `validate` job will install the CDK app, type-check, run template
assertions and synthesize the CloudFormation templates. The `deploy` job will
not run.

## How to enable the deploy job in a future delivery

Do **not** enable until the team explicitly agrees AWS deployments are in
scope and the account owner has provisioned the resources below.

### 1. Provision an AWS account and IAM role

- Create (or reuse) an AWS account for the deployment target.
- Create an IAM role assumable from GitHub Actions via OIDC. The role's trust
  policy should restrict the `sub` claim to
  `repo:NicoXtreme/Uber-Cloud-Computing-Project:*` (or narrower, e.g. only
  `environment:prod`). Grant it the permissions required by the CDK stacks.
- Bootstrap the target account/region: `npx cdk bootstrap aws://<account>/<region>`.

### 2. Configure GitHub Environments

Create one GitHub Environment per target (`dev`, `staging`, `prod`). Add
protection rules appropriate to each (required reviewers for `prod`, etc.).
Attach the following secrets to each environment:

| Secret                 | Description                                   |
|------------------------|-----------------------------------------------|
| `AWS_ACCOUNT_ID`       | Target AWS account ID.                        |
| `AWS_REGION`           | Target AWS region (e.g. `us-east-1`).         |
| `AWS_DEPLOY_ROLE_ARN`  | ARN of the IAM role to assume via OIDC.       |

### 3. Enable the deploy steps

In `.github/workflows/aws-delivery.yml`, uncomment the enablement checklist at
the bottom of the `deploy` job:

- `Configure AWS credentials via OIDC` (uses `aws-actions/configure-aws-credentials@v4`).
- Checkout, Node.js setup, `npm ci`, `npm run build`.
- `npx cdk diff --all` (dry-run against the live stack).
- `npx cdk deploy --all --require-approval never`.

Remove or comment the "Deploy step is intentionally disabled" step once the
real deploy steps are live.

### 4. Trigger a deploy

1. Open **Actions → AWS Delivery (manual, disabled) → Run workflow**.
2. Check `enable_deploy`.
3. Pick the target `environment`.
4. Type `DEPLOY` into the `confirm` input.
5. Click **Run workflow**.

The `deploy` job will:

- Verify the confirmation phrase.
- Verify the three required secrets are configured.
- Assume the IAM role via OIDC and run `cdk diff` + `cdk deploy`.

## Safety notes

- The workflow uses `workflow_dispatch` only. Push and pull-request events do
  not trigger it, so merging to `main` never deploys.
- `enable_deploy` defaults to `false` and is required. Running without ticking
  it produces a validation-only run.
- `confirm` must equal `DEPLOY` exactly. Any other value aborts the deploy job.
- Deploy steps are gated behind the GitHub Environment, so environment-level
  protection rules (required reviewers, wait timers, branch restrictions) also
  apply before any AWS call is made.
