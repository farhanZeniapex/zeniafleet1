#!/usr/bin/env bash
# Give the Zenia Fleets EC2 box permission to read/write documents in
# s3://zenia-fleets — using an INSTANCE ROLE, not access keys.
#
#     bash deploy/s3-role.sh
#
# Run this on your Mac, with AWS credentials that can manage IAM.
#
# Why a role and not keys in .env: an instance role hands the box short-lived
# credentials that AWS rotates on its own and that never exist as a string
# anywhere — not in .env, not in a backup of .env, not in a terminal buffer,
# not in this repo. Nothing has to be typed, so nothing can be leaked. The
# application code needs no change either: it already reads the standard
# credential chain, which finds the role automatically.
#
# Safe to re-run: every step is skipped if it already exists.
set -euo pipefail

BUCKET="${DOC_S3_BUCKET:-zenia-fleets}"
PREFIX="${DOC_S3_PREFIX:-ZENIA_DOCS}"
ROLE="${ZENIA_ROLE:-ZeniaFleetsDocs}"
INSTANCE="${ZENIA_INSTANCE:-i-03cd8113e850ac858}"
REGION="${AWS_REGION:-ap-south-1}"

say() { printf '\n\033[1;36m==> %s\033[0m\n' "$*"; }

command -v aws >/dev/null || { echo "aws CLI not found"; exit 1; }
echo "Account: $(aws sts get-caller-identity --query Account --output text)"
echo "Role   : $ROLE      Instance: $INSTANCE      Bucket: s3://$BUCKET"

# If the instance already carries a profile, the IAM work is done — whether this
# script did it or somebody did it by hand in the console. Checking first means
# an operator who took the console route is not sent back through CLI calls
# their user is not allowed to make anyway.
ATTACHED=$(aws ec2 describe-iam-instance-profile-associations --region "$REGION" \
  --filters "Name=instance-id,Values=$INSTANCE" \
  --query 'IamInstanceProfileAssociations[?State!=`disassociated`].IamInstanceProfile.Arn' \
  --output text 2>/dev/null || true)
if [ -n "$ATTACHED" ] && [ "$ATTACHED" != "None" ]; then
  say "Already attached"
  echo "   $ATTACHED"
  echo "   Nothing to do here — go straight to the server step."
  exit 0
fi

# ------------------------------------------------------------------ role
say "IAM role"
if aws iam get-role --role-name "$ROLE" >/dev/null 2>&1; then
  echo "   already exists — leaving it alone"
else
  if ! aws iam create-role --role-name "$ROLE" \
    --description "Zenia Fleets API: tenant documents in s3://$BUCKET" \
    --assume-role-policy-document '{
      "Version":"2012-10-17",
      "Statement":[{"Effect":"Allow","Principal":{"Service":"ec2.amazonaws.com"},"Action":"sts:AssumeRole"}]
    }' >/dev/null 2>/tmp/zenia-iam-err; then

    if grep -q "AccessDenied\|not authorized" /tmp/zenia-iam-err; then
      cat <<HELP

  This AWS user cannot create IAM roles:

$(sed 's/^/    /' /tmp/zenia-iam-err)

  That is an account-permissions limit, not a problem with this script.
  Someone with AWS console admin has to create the role once — it takes
  about two minutes, and afterwards re-running this script finishes the job.

  IN THE AWS CONSOLE
  ------------------
  1. IAM -> Roles -> Create role
       Trusted entity : AWS service
       Use case       : EC2
       Name           : $ROLE

  2. Skip the permissions step (Next, Next, Create).

  3. Open the new role -> Permissions -> Add permissions
       -> Create inline policy -> JSON, paste exactly:

  {
    "Version": "2012-10-17",
    "Statement": [
      {
        "Effect": "Allow",
        "Action": ["s3:GetObject", "s3:PutObject", "s3:DeleteObject"],
        "Resource": "arn:aws:s3:::$BUCKET/$PREFIX/*"
      },
      {
        "Effect": "Allow",
        "Action": ["s3:ListBucket"],
        "Resource": "arn:aws:s3:::$BUCKET",
        "Condition": { "StringLike": { "s3:prefix": ["$PREFIX/*", "$PREFIX"] } }
      }
    ]
  }

     Name it ZeniaFleetsDocsAccess.

  4. EC2 -> Instances -> $INSTANCE
       Actions -> Security -> Modify IAM role -> pick $ROLE -> Update
     (no reboot needed)

  Then run this script again — it will see the role and carry on, or you
  can go straight to the server step.

HELP
      rm -f /tmp/zenia-iam-err
      exit 1
    fi

    echo "   create-role failed:"; sed 's/^/     /' /tmp/zenia-iam-err; rm -f /tmp/zenia-iam-err
    exit 1
  fi
  rm -f /tmp/zenia-iam-err
  echo "   created"
fi

# ------------------------------------------------------------------ policy
# Scoped to this bucket AND this prefix. The API has no reason to touch anything
# else in the account, and a role that can only do its job is a role that cannot
# be turned into something else later.
say "Inline policy (scoped to $BUCKET/$PREFIX/*)"
aws iam put-role-policy --role-name "$ROLE" --policy-name ZeniaFleetsDocsAccess \
  --policy-document "{
    \"Version\": \"2012-10-17\",
    \"Statement\": [
      {
        \"Sid\": \"ObjectAccessWithinPrefix\",
        \"Effect\": \"Allow\",
        \"Action\": [\"s3:GetObject\", \"s3:PutObject\", \"s3:DeleteObject\"],
        \"Resource\": \"arn:aws:s3:::$BUCKET/$PREFIX/*\"
      },
      {
        \"Sid\": \"ListOnlyThisPrefix\",
        \"Effect\": \"Allow\",
        \"Action\": [\"s3:ListBucket\"],
        \"Resource\": \"arn:aws:s3:::$BUCKET\",
        \"Condition\": { \"StringLike\": { \"s3:prefix\": [\"$PREFIX/*\", \"$PREFIX\"] } }
      }
    ]
  }" >/dev/null
echo "   written"

# ------------------------------------------------------------------ profile
say "Instance profile"
if aws iam get-instance-profile --instance-profile-name "$ROLE" >/dev/null 2>&1; then
  echo "   already exists"
else
  aws iam create-instance-profile --instance-profile-name "$ROLE" >/dev/null
  aws iam add-role-to-instance-profile --instance-profile-name "$ROLE" --role-name "$ROLE" >/dev/null
  echo "   created and linked to the role"
  # IAM is eventually consistent: attaching a profile seconds after creating it
  # fails with "Invalid IAM Instance Profile name" surprisingly often.
  echo "   waiting 12s for IAM to propagate"
  sleep 12
fi

# ------------------------------------------------------------------ attach
say "Attaching to $INSTANCE"
EXISTING=$(aws ec2 describe-iam-instance-profile-associations --region "$REGION" \
  --filters "Name=instance-id,Values=$INSTANCE" \
  --query 'IamInstanceProfileAssociations[?State!=`disassociated`].IamInstanceProfile.Arn' --output text)
if [ -n "$EXISTING" ] && [ "$EXISTING" != "None" ]; then
  echo "   already has a profile: $EXISTING"
else
  aws ec2 associate-iam-instance-profile --region "$REGION" \
    --instance-id "$INSTANCE" \
    --iam-instance-profile "Name=$ROLE" >/dev/null
  echo "   attached (no reboot needed)"
fi

cat <<NEXT

=====================================================================
  DONE. Now switch the API over to S3:

  1. ssh -i ~/Downloads/Zenia_Fleets.pem ubuntu@13.203.78.125
  2. sudo tee -a /opt/zenia-fleets/api/.env >/dev/null <<'ENV'
DOC_STORAGE=s3
DOC_S3_BUCKET=$BUCKET
DOC_S3_PREFIX=$PREFIX
AWS_REGION=$REGION
ENV
  3. cd /opt/zenia-fleets/api && sudo -u zenia node src/migrate-docs-s3.js --move
  4. sudo systemctl restart zenia-fleets-api
  5. curl -s https://fleets.zeniafleets.com/health

     Expect: "doc_storage":"s3"

  If step 4 leaves the API dead, the role has not propagated to the box
  yet — wait a minute and restart again. The API refuses to start with
  DOC_STORAGE=s3 and no working credentials ON PURPOSE, so that a broken
  storage config is a loud failure at boot instead of a silent one at
  the moment somebody uploads an RC copy.
=====================================================================
NEXT
