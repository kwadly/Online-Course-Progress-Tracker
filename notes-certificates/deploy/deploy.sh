#!/bin/bash
# Builds and deploys the Notes & Certificates service on Floci.
#   Run from the project root:  bash notes-certificates/deploy/deploy.sh
# AWS services used, and why:
#   S3              stores the certificate files
#   Lambda          runs the Express app without a server
#   API Gateway     gives the Lambda a public HTTP address
#   IAM             lets the Lambda use only its own logs, secret and bucket folder
#   Secrets Manager keeps DATABASE_URL and JWT_SECRET out of the code and the zip
#   CloudWatch Logs collects the request log lines (method, path, status, time)
set -e
cd "$(dirname "$0")/../.."

ACCOUNT=000000000000
REGION=us-east-1
FUNCTION=notes-certificates-api
ROLE=notes-certificates-lambda-role
SECRET=notes-certificates/app
BUCKET=course-tracker-certificates
API_NAME=notes-certificates-http-api
POLICY_BASE=arn:aws:iam::$ACCOUNT:policy
DIR=notes-certificates

if [ "$(aws sts get-caller-identity --query Account --output text)" != "$ACCOUNT" ]; then
  echo "Not talking to Floci. Start it first (see the team guide, step 6)."
  exit 1
fi

echo "1/6 Building the zip and the secret file"
(cd $DIR && npm install && npm run zip)
node $DIR/scripts/make-secret-json.js

echo "2/6 IAM role and policies"
if ! aws iam get-role --role-name $ROLE > /dev/null 2>&1; then
  aws iam create-role --role-name $ROLE --assume-role-policy-document file://$DIR/deploy/iam/trust-policy.json > /dev/null
fi
for P in "notes-certificates-logs-policy:logs-policy.json" "notes-certificates-secrets-policy:secrets-policy.json" "notes-certificates-s3-policy:s3-policy.json"; do
  NAME=${P%%:*}
  FILE=${P##*:}
  if ! aws iam get-policy --policy-arn $POLICY_BASE/$NAME > /dev/null 2>&1; then
    aws iam create-policy --policy-name $NAME --policy-document file://$DIR/deploy/iam/$FILE > /dev/null
  fi
  aws iam attach-role-policy --role-name $ROLE --policy-arn $POLICY_BASE/$NAME
done

echo "3/6 Secrets Manager"
if aws secretsmanager describe-secret --secret-id $SECRET > /dev/null 2>&1; then
  aws secretsmanager put-secret-value --secret-id $SECRET --secret-string file://$DIR/dist/secret.json > /dev/null
else
  aws secretsmanager create-secret --name $SECRET --secret-string file://$DIR/dist/secret.json > /dev/null
fi
rm -f $DIR/dist/secret.json

echo "4/6 S3 bucket for certificate files"
aws s3api head-bucket --bucket $BUCKET > /dev/null 2>&1 || aws s3 mb s3://$BUCKET > /dev/null

echo "5/6 Lambda function"
ENVIRONMENT="Variables={SECRET_NAME=$SECRET,S3_BUCKET=$BUCKET}"
if aws lambda get-function --function-name $FUNCTION > /dev/null 2>&1; then
  aws lambda update-function-code --function-name $FUNCTION --zip-file fileb://$DIR/dist/lambda.zip > /dev/null
  aws lambda wait function-updated-v2 --function-name $FUNCTION
  aws lambda update-function-configuration --function-name $FUNCTION --environment "$ENVIRONMENT" > /dev/null
else
  aws lambda create-function --function-name $FUNCTION --runtime nodejs24.x --handler lambda.handler \
    --role arn:aws:iam::$ACCOUNT:role/$ROLE --zip-file fileb://$DIR/dist/lambda.zip \
    --timeout 15 --memory-size 256 --environment "$ENVIRONMENT" > /dev/null
fi
aws lambda wait function-updated-v2 --function-name $FUNCTION

echo "6/6 API Gateway"
API_ID=$(aws apigatewayv2 get-apis --query "Items[?Name=='$API_NAME'].ApiId | [0]" --output text)
if [ -z "$API_ID" ] || [ "$API_ID" = "None" ]; then
  API_ID=$(aws apigatewayv2 create-api --name $API_NAME --protocol-type HTTP --query ApiId --output text)
  INTEGRATION_ID=$(aws apigatewayv2 create-integration --api-id $API_ID --integration-type AWS_PROXY \
    --payload-format-version 2.0 --integration-uri arn:aws:lambda:$REGION:$ACCOUNT:function:$FUNCTION \
    --query IntegrationId --output text)
  aws apigatewayv2 create-route --api-id $API_ID --route-key "ANY /api/{proxy+}" --target integrations/$INTEGRATION_ID > /dev/null
  # The two routes below serve the web page (index.html, style.css, app.js)
  aws apigatewayv2 create-route --api-id $API_ID --route-key "GET /" --target integrations/$INTEGRATION_ID > /dev/null
  aws apigatewayv2 create-route --api-id $API_ID --route-key "GET /{proxy+}" --target integrations/$INTEGRATION_ID > /dev/null
  aws apigatewayv2 create-stage --api-id $API_ID --stage-name '$default' --auto-deploy > /dev/null
fi
aws lambda add-permission --function-name $FUNCTION --statement-id apigw-invoke-$API_ID \
  --action lambda:InvokeFunction --principal apigateway.amazonaws.com \
  --source-arn "arn:aws:execute-api:$REGION:$ACCOUNT:$API_ID/*" > /dev/null 2>&1 || true

echo "Done"
echo "API URL:  http://$API_ID.execute-api.localhost.floci.io:4566"
echo "Check it: curl http://$API_ID.execute-api.localhost.floci.io:4566/api/health"
echo "Logs:     aws logs tail /aws/lambda/$FUNCTION --since 10m"
