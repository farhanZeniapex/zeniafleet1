#!/bin/bash
# One-time: connect Box B (13.234.122.151) to GitHub so pushes to main deploy.
# Run this yourself on the Mac, from the repo root:
#     bash deploy/github-runner/connect-box.sh
#
# Why it exists: the server's firewall allows SSH from one fixed IP only, and the
# office internet address changes. This script (1) opens SSH for YOUR current
# address only, (2) installs the GitHub runner on the box, (3) closes that
# temporary opening again, even if a step fails. After this, deploys go through
# GitHub and need no SSH at all.
set -euo pipefail

HOST=13.234.122.151
SG=sg-0964f762d04ba430b
REGION=ap-south-1
KEY="${ZF_KEY:-$HOME/.ssh/PULPIT_New_Backend.pem}"
REPO=PULPIT221090/zeniafleets
HERE="$(cd "$(dirname "$0")" && pwd)"

[ -f "$KEY" ] || { echo "Key not found: $KEY (copy it from Drive E PemKeys to ~/.ssh and chmod 600)"; exit 1; }
command -v aws >/dev/null || { echo "aws CLI not found"; exit 1; }
command -v gh >/dev/null || { echo "gh CLI not found"; exit 1; }

IP=$(curl -s -m 10 https://checkip.amazonaws.com | tr -d '[:space:]')
[[ "$IP" =~ ^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$ ]] || { echo "Could not read your public IP"; exit 1; }
CIDR="$IP/32"
echo "==> Your address is $IP"

OPENED=0
close_rule() {
  if [ "$OPENED" = 1 ]; then
    echo "==> Closing the temporary SSH opening for $CIDR"
    aws ec2 revoke-security-group-ingress --region "$REGION" --group-id "$SG" --protocol tcp --port 22 --cidr "$CIDR" >/dev/null \
      && echo "    closed" || echo "    COULD NOT CLOSE: remove $CIDR on port 22 from $SG by hand"
  fi
}
trap close_rule EXIT

if nc -z -G 5 "$HOST" 22 2>/dev/null; then
  echo "==> SSH already reachable from here, no firewall change needed"
else
  echo "==> Opening SSH for $CIDR only (temporary)"
  aws ec2 authorize-security-group-ingress --region "$REGION" --group-id "$SG" \
    --ip-permissions "IpProtocol=tcp,FromPort=22,ToPort=22,IpRanges=[{CidrIp=$CIDR,Description=temp-github-runner-setup}]" >/dev/null
  OPENED=1
  for i in $(seq 1 10); do nc -z -G 3 "$HOST" 22 2>/dev/null && break; sleep 2; done
fi

echo "==> Installing the GitHub runner on the box"
TOKEN=$(gh api -X POST "repos/$REPO/actions/runners/registration-token" --jq .token)
ssh -i "$KEY" -o ConnectTimeout=20 -o StrictHostKeyChecking=accept-new "ubuntu@$HOST" "bash -s -- $TOKEN" < "$HERE/setup-runner.sh"

echo "==> Runner status on GitHub:"
gh api "repos/$REPO/actions/runners" --jq '.runners[] | "    \(.name): \(.status)"'
echo "==> Done. Start the first deploy: GitHub > zeniafleets > Actions > Deploy production (Box B) > Run workflow"
echo "    or:  gh workflow run deploy-prod.yml -R $REPO"
