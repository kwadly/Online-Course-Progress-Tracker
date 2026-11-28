#!/bin/bash
# Deploys Mohammed's Study Tracking service on Floci next to Course & Enrollment.
# Safe to run again: each part checks whether it already exists.
set -e
cd "$(dirname "$0")/../.."

ACCOUNT=000000000000
REGION=us-east-1
ROLE=study-tracking-role
POLICY=study-tracking-logs-policy
POLICY_ARN=arn:aws:iam::$ACCOUNT:policy/$POLICY
API_FN=study-tracking-api
JOB_FN=study-tracking-job
API_NAME=study-tracking-http-api

if [ "$(aws sts get-caller-identity --query Account --output text)" != "$ACCOUNT" ]; then
  echo "Not talking to Floci. Start it first."
  exit 1
fi
if [ ! -f study-tracking/.env ]; then
  echo "study-tracking/.env is missing."
  exit 1
fi
if ! grep -q "cors" study-tracking/app.js; then
  echo "Mohammed's CORS change is not in your copy yet. Merge his branch into main, then merge origin/main into yours."
  exit 1
fi

KHALED_API_ID=$(aws apigatewayv2 get-apis --query "Items[?Name=='course-enrollment-http-api'].ApiId | [0]" --output text)
if [ -z "$KHALED_API_ID" ] || [ "$KHALED_API_ID" = "None" ]; then
  echo "Course & Enrollment API not found. Run infra/scripts/deploy.sh first."
  exit 1
fi

echo "1/5 Building the zip and the settings file"
mkdir -p study-tracking/dist
(cd study-tracking && npm install --no-audit --no-fund > /dev/null && node build-zip.js && mv function.zip dist/function.zip)
node infra/scripts/make-study-env.js $KHALED_API_ID

echo "2/5 IAM role and policy"
if ! aws iam get-role --role-name $ROLE > /dev/null 2>&1; then
  aws iam create-role --role-name $ROLE --assume-role-policy-document file://infra/iam/trust-policy.json > /dev/null
fi
if ! aws iam get-policy --policy-arn $POLICY_ARN > /dev/null 2>&1; then
  aws iam create-policy --policy-name $POLICY --policy-document file://infra/iam/study-logs-policy.json > /dev/null
fi
aws iam attach-role-policy --role-name $ROLE --policy-arn $POLICY_ARN

echo "3/5 Lambda functions"
for F in "$API_FN:lambda.handler:30" "$JOB_FN:jobHandler.handler:120"; do
  NAME=${F%%:*}
  REST=${F#*:}
  HANDLER=${REST%%:*}
  TIMEOUT=${REST##*:}
  if aws lambda get-function --function-name $NAME > /dev/null 2>&1; then
    aws lambda update-function-code --function-name $NAME --zip-file fileb://study-tracking/dist/function.zip > /dev/null
    aws lambda wait function-updated-v2 --function-name $NAME
    aws lambda update-function-configuration --function-name $NAME --environment file://study-tracking/dist/study-env.json > /dev/null
  else
    aws lambda create-function --function-name $NAME --runtime nodejs24.x --handler $HANDLER --role arn:aws:iam::$ACCOUNT:role/$ROLE --timeout $TIMEOUT --memory-size 256 --zip-file fileb://study-tracking/dist/function.zip --environment file://study-tracking/dist/study-env.json > /dev/null
  fi
  aws lambda wait function-updated-v2 --function-name $NAME
done

echo "4/5 API Gateway"
API_ID=$(aws apigatewayv2 get-apis --query "Items[?Name=='$API_NAME'].ApiId | [0]" --output text)
if [ -z "$API_ID" ] || [ "$API_ID" = "None" ]; then
  API_ID=$(aws apigatewayv2 create-api --name $API_NAME --protocol-type HTTP --query ApiId --output text)
  INTEGRATION_ID=$(aws apigatewayv2 create-integration --api-id $API_ID --integration-type AWS_PROXY --payload-format-version 2.0 --integration-uri arn:aws:lambda:$REGION:$ACCOUNT:function:$API_FN --query IntegrationId --output text)
  aws apigatewayv2 create-route --api-id $API_ID --route-key "ANY /api/{proxy+}" --target integrations/$INTEGRATION_ID > /dev/null
  aws apigatewayv2 create-stage --api-id $API_ID --stage-name '$default' --auto-deploy > /dev/null
fi
aws lambda add-permission --function-name $API_FN --statement-id apigw-invoke-$API_ID --action lambda:InvokeFunction --principal apigateway.amazonaws.com --source-arn "arn:aws:execute-api:$REGION:$ACCOUNT:$API_ID/*" > /dev/null 2>&1 || true

echo "5/5 Done"
echo "Study API ID:  $API_ID"
echo "Study API URL: http://$API_ID.execute-api.localhost.floci.io:4566"