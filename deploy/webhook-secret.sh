#!/usr/bin/env bash
# Regenerate ONLY the Razorpay webhook signing secret.
#
# Separate from razorpay-live.sh on purpose: re-running that would ask for the
# API key pair again, and there is no reason to handle a live key secret in
# order to fix a webhook secret.
#
#     ssh -t -i ~/Downloads/Zenia_Fleets.pem ubuntu@13.203.78.125 'bash /tmp/webhook-secret.sh'
#
set -euo pipefail

E=/opt/zenia-fleets/api/.env
[ -f "$E" ] || { echo "Not found: $E — are you on the server?"; exit 1; }

CUR=$(sudo cat "$E" | awk -F= '/^RAZORPAY_WEBHOOK_SECRET=/{print length($2)}')
echo
echo "Current webhook secret: ${CUR:-0} characters"
if [ "${CUR:-0}" -lt 16 ]; then
  echo "  -> too short to be safe. A short secret means anyone who guesses it can"
  echo "     forge a 'payment.captured' event and create a PAID booking for free."
fi

WSEC=$(openssl rand -hex 24)   # 48 hex chars; no pipe, so no SIGPIPE trap
[ ${#WSEC} -ge 32 ] || { echo "Generation failed. Aborting."; exit 1; }

OWNER=$(sudo stat -c '%U:%G' "$E")
MODE=$(sudo stat -c '%a' "$E")
BAK="$E.bak.$(date +%Y%m%d-%H%M%S)"
sudo cp -p "$E" "$BAK"

TMP=$(mktemp); chmod 600 "$TMP"
# `sudo cat |` because the file is 0600 root-ish and this runs as ubuntu; the
# secret rides in awk's ENVIRON, never in argv where `ps` could read it.
sudo cat "$E" | W="$WSEC" awk '
  /^RAZORPAY_WEBHOOK_SECRET=/ { print "RAZORPAY_WEBHOOK_SECRET=" ENVIRON["W"]; done=1; next }
                              { print }
  END { if (!done) print "RAZORPAY_WEBHOOK_SECRET=" ENVIRON["W"] }
' > "$TMP"

BEFORE=$(sudo cat "$E" | wc -l)
AFTER=$(wc -l < "$TMP")
if [ "$AFTER" -lt "$BEFORE" ]; then
  echo "Refusing to write: $AFTER lines from $BEFORE. Original untouched."
  rm -f "$TMP"; exit 1
fi

sudo chown "$OWNER" "$TMP"
sudo chmod "$MODE"  "$TMP"
sudo mv "$TMP" "$E"

sudo systemctl restart zenia-fleets-api
sleep 3
echo "API: $(systemctl is-active zenia-fleets-api)"
echo "New webhook secret length: $(sudo cat "$E" | awk -F= '/^RAZORPAY_WEBHOOK_SECRET=/{print length($2)}') characters"
echo "Backup: $BAK"

# The secret is deliberately NOT printed here.
#
# Terminal output gets copied wholesale into chat windows, tickets and
# screenshots — that is normal behaviour, not carelessness, and a "do not paste
# this" banner does not survive contact with it. So this script's output stays
# safe to share, and reading the secret takes a separate, deliberate command
# whose output is obviously just the secret and nothing else.
SECRET_FILE=/root/razorpay-webhook-secret.txt
printf '%s\n' "$WSEC" | sudo tee "$SECRET_FILE" > /dev/null
sudo chmod 600 "$SECRET_FILE"
sudo chown root:root "$SECRET_FILE"

cat <<BANNER

=====================================================================
  WEBHOOK SECRET UPDATED  (not shown here — see below)

  1. Read it, on its own, with:

       sudo cat $SECRET_FILE

  2. Razorpay -> Settings -> Webhooks -> edit / add:

       URL     https://fleets.zeniafleets.com/website/razorpay_webhook
       Event   payment.captured        (that one only)
       Secret  <paste what step 1 printed>

  Everything above this banner is safe to share. The output of step 1
  is not — it goes to the Razorpay dashboard and nowhere else.
=====================================================================
BANNER
