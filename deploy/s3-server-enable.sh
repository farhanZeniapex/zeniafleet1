#!/usr/bin/env bash
# Switch the Zenia Fleets API from local-disk documents to S3.
#
# Runs ON THE SERVER, after the instance role is attached:
#     ssh -t -i ~/Downloads/Zenia_Fleets.pem ubuntu@13.203.78.125 'bash /tmp/s3-server-enable.sh'
#
# Safe to re-run: the .env edit replaces existing keys rather than appending
# duplicates, and the migration skips documents already in S3.
set -euo pipefail

E=/opt/zenia-fleets/api/.env
APP=/opt/zenia-fleets/api
BUCKET="${DOC_S3_BUCKET:-zenia-fleets}"
PREFIX="${DOC_S3_PREFIX:-ZENIA_DOCS}"
REGION="${AWS_REGION:-ap-south-1}"

[ -f "$E" ] || { echo "Not found: $E — are you on the server?"; exit 1; }

say() { printf '\n\033[1;36m==> %s\033[0m\n' "$*"; }

# ---------------------------------------------------------------- role check
# Check BEFORE editing anything. The API refuses to boot with DOC_STORAGE=s3
# and no credentials (on purpose), so writing the config first and discovering
# the role is missing afterwards would mean a dead API instead of a clear message.
say "Checking the instance role"
TK=$(curl -s --max-time 3 -X PUT "http://169.254.169.254/latest/api/token" \
       -H "x-aws-ec2-metadata-token-ttl-seconds: 60" || true)
ROLE=$(curl -s --max-time 3 -H "x-aws-ec2-metadata-token: $TK" \
       http://169.254.169.254/latest/meta-data/iam/security-credentials/ 2>/dev/null || true)
case "$ROLE" in
  ""|*"404"*|*"<html"*)
    echo "   No IAM role is attached to this instance."
    echo "   Run deploy/s3-role.sh from the Mac first, wait ~30s, then re-run this."
    echo "   Nothing was changed."
    exit 1 ;;
esac
echo "   role: $ROLE"

# ---------------------------------------------------------------- env
say "Writing storage config into .env"
OWNER=$(sudo stat -c '%U:%G' "$E")
MODE=$(sudo stat -c '%a' "$E")
BAK="$E.bak.$(date +%Y%m%d-%H%M%S)"
sudo cp -p "$E" "$BAK"

TMP=$(mktemp); chmod 600 "$TMP"
# `sudo cat |` because .env is 0600 and owned by the app user while this runs as
# ubuntu — the shell would do a plain redirect as the wrong user.
sudo cat "$E" | awk -v b="$BUCKET" -v p="$PREFIX" -v r="$REGION" '
  /^DOC_STORAGE=/    { next }
  /^DOC_S3_BUCKET=/  { next }
  /^DOC_S3_PREFIX=/  { next }
  /^AWS_REGION=/     { next }
                     { print }
  END {
    print ""
    print "# --- document storage (s3://" b "/" p "/<TENANT>/...) ---"
    print "DOC_STORAGE=s3"
    print "DOC_S3_BUCKET=" b
    print "DOC_S3_PREFIX=" p
    print "AWS_REGION=" r
  }
' > "$TMP"

# a truncated .env takes the API down with a missing DB password, and that
# failure looks nothing like this step
BEFORE=$(sudo cat "$E" | grep -c '=' || true)
AFTER=$(grep -c '=' "$TMP" || true)
if [ "$AFTER" -lt "$BEFORE" ]; then
  echo "   Refusing to write: $AFTER settings from $BEFORE. Original untouched."
  rm -f "$TMP"; exit 1
fi
sudo chown "$OWNER" "$TMP"; sudo chmod "$MODE" "$TMP"; sudo mv "$TMP" "$E"
echo "   done (backup: $BAK)"

# ---------------------------------------------------------------- migrate
say "Creating tenant folders and lifting on-disk documents into S3"
cd "$APP"
sudo -u zenia npm run --silent migrate -- --move

# ---------------------------------------------------------------- restart
say "Restarting the API"
sudo systemctl restart zenia-fleets-api
sleep 4
if ! systemctl is-active --quiet zenia-fleets-api; then
  echo "   API did not come back. Last lines:"
  sudo journalctl -u zenia-fleets-api -n 20 --no-pager
  echo
  echo "   To roll back: sudo cp $BAK $E && sudo systemctl restart zenia-fleets-api"
  exit 1
fi
echo "   active"

say "Verifying"
curl -s http://127.0.0.1:5055/health; echo

cat <<'DONE'

=====================================================================
  Documents now live in s3://zenia-fleets/ZENIA_DOCS/<TENANT>/

  /health should read  "doc_storage":"s3"

  The local copies under /opt/zenia-fleets/api/uploads were NOT
  deleted. Open a couple of documents in the console first; once you
  are satisfied they load from S3, remove that directory by hand.
=====================================================================
DONE
