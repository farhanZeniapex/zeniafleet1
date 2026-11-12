#!/usr/bin/env bash
# Flip Zenia Fleets into Razorpay LIVE mode.
#
# Runs ON THE SERVER, interactively. Secrets are typed at a hidden prompt, so
# they never touch shell history, never appear in `ps`, and are never written
# anywhere except the .env this script edits.
#
#     ssh -t -i ~/Downloads/Zenia_Fleets.pem ubuntu@13.203.78.125 'bash /tmp/razorpay-live.sh'
#
set -euo pipefail

E=/opt/zenia-fleets/api/.env
[ -f "$E" ] || { echo "Not found: $E — are you on the server?"; exit 1; }

echo
echo "Zenia Fleets — Razorpay live mode"
echo "---------------------------------"
echo "Use the ROTATED key pair. If you have not rotated yet, stop and do that first."
echo

read -r -p "LIVE Key ID (rzp_live_...): " KID
case "$KID" in
  rzp_live_*) ;;
  rzp_test_*) echo "That is a TEST key. Aborting."; exit 1 ;;
  *)          echo "That does not look like a Razorpay key id. Aborting."; exit 1 ;;
esac

# This key id was pasted into a chat transcript on 2026-07-23 and must be
# treated as public. Refusing outright rather than warning: a key that is known
# to be exposed has no business reaching a production .env, and "I'll rotate it
# later" is how it stays there for a year.
if [ "$KID" = "rzp_live_TGtyhe7n9uNQvf" ]; then
  echo
  echo "  This is the key pair that was pasted into chat on 23 Jul 2026."
  echo "  It must be considered public. Rotate it first:"
  echo "    dashboard.razorpay.com -> Settings -> API Keys -> Generate,"
  echo "    then DELETE this one."
  echo
  echo "  Aborting. Nothing was written."
  exit 1
fi

read -r -s -p "LIVE Key Secret (hidden, nothing will appear): " KSEC; echo
[ -n "$KSEC" ] || { echo "Empty secret. Aborting."; exit 1; }

# The webhook secret is a string you invent, NOT the key secret. Confusing the
# two is the single most common reason webhooks silently fail, so generate it.
read -r -p "Generate the webhook secret for you? [Y/n]: " GEN
if [[ "${GEN:-Y}" =~ ^[Nn] ]]; then
  read -r -s -p "Webhook secret (hidden): " WSEC; echo
  [ -n "$WSEC" ] || { echo "Empty. Aborting."; exit 1; }
  # A hidden prompt shows nothing as you type, so it is easy to answer it as if
  # it were still the previous yes/no question — which is how a webhook secret
  # ends up being the single character "Y". Anything that short is not a secret.
  if [ ${#WSEC} -lt 16 ]; then
    echo
    echo "  That is ${#WSEC} character(s). A webhook secret must be at least 16."
    echo "  Anyone who guesses it can forge a 'payment.captured' event and create"
    echo "  a PAID booking without paying. Re-run and press Enter to have one"
    echo "  generated for you."
    echo
    echo "  Aborting. Nothing was written."
    exit 1
  fi
else
  # `tr -dc … < /dev/urandom | head -c 40` is the obvious idiom and it is WRONG
  # here: head closes the pipe at 40 bytes, tr dies of SIGPIPE, and under
  # `set -o pipefail` the pipeline exits 141 — killing the script one line
  # before it writes anything. openssl needs no pipe at all.
  if command -v openssl >/dev/null 2>&1; then
    WSEC=$(openssl rand -hex 20)
  else
    WSEC=$(LC_ALL=C tr -dc 'A-Za-z0-9' < /dev/urandom 2>/dev/null | head -c 40 || true)
  fi
  [ -n "$WSEC" ] || { echo "Could not generate a webhook secret. Aborting."; exit 1; }
  echo "Generated a 40-character webhook secret."
fi

OWNER=$(sudo stat -c '%U:%G' "$E")
MODE=$(sudo stat -c '%a' "$E")
BAK="$E.bak.$(date +%Y%m%d-%H%M%S)"
sudo cp -p "$E" "$BAK"

# awk via ENVIRON, not sed: a secret can contain / & \ and other characters that
# would corrupt a sed replacement (or silently truncate the key).
#
# The file is zenia:zenia 0600 and this script runs as ubuntu, so awk cannot open
# it directly — `sudo cat` feeds it on STDIN instead. Note what this is NOT:
# `sudo env K1=... awk` would also work, but it puts the live key secret into the
# process argument list, where any user on the box can read it out of `ps`.
# A command-prefix assignment stays in awk's environment, which is not world
# readable. The pipe is the point, not an accident.
TMP=$(mktemp)
chmod 600 "$TMP"
sudo cat "$E" | K1="$KID" K2="$KSEC" K3="$WSEC" awk '
  /^RAZORPAY_MODE=/            { print "RAZORPAY_MODE=live";                              m=1; next }
  /^RAZORPAY_KEY_ID=/          { print "RAZORPAY_KEY_ID="          ENVIRON["K1"];         a=1; next }
  /^RAZORPAY_KEY_SECRET=/      { print "RAZORPAY_KEY_SECRET="      ENVIRON["K2"];         b=1; next }
  /^RAZORPAY_WEBHOOK_SECRET=/  { print "RAZORPAY_WEBHOOK_SECRET="  ENVIRON["K3"];         c=1; next }
                               { print }
  END {
    if (!m) print "RAZORPAY_MODE=live"
    if (!a) print "RAZORPAY_KEY_ID="         ENVIRON["K1"]
    if (!b) print "RAZORPAY_KEY_SECRET="     ENVIRON["K2"]
    if (!c) print "RAZORPAY_WEBHOOK_SECRET=" ENVIRON["K3"]
  }
' > "$TMP"

# Refuse to install a file that lost lines — a truncated .env takes the API down
# with a missing DB password, and the failure would look nothing like this step.
# `sudo wc -l < "$E"` looks right and is not: the SHELL performs the redirect,
# as the unprivileged user, before sudo ever runs. Same trap as the awk above.
BEFORE=$(sudo cat "$E" | wc -l)
AFTER=$(wc -l < "$TMP")
if [ "$AFTER" -lt "$BEFORE" ]; then
  echo "Refusing to write: rewrite produced $AFTER lines from $BEFORE. Original untouched."
  rm -f "$TMP"; exit 1
fi

sudo chown "$OWNER" "$TMP"
sudo chmod "$MODE"  "$TMP"
sudo mv "$TMP" "$E"

echo
echo "Written. Restarting the API..."
sudo systemctl restart zenia-fleets-api
sleep 3
systemctl is-active zenia-fleets-api

echo
echo "Sanity check (no secrets shown):"
sudo grep -E '^RAZORPAY_MODE' "$E"
sudo grep -E '^RAZORPAY_KEY_ID' "$E" | cut -c1-26
sudo awk -F= '/^RAZORPAY_KEY_SECRET=/{print "  key secret: "length($2)" chars"} /^RAZORPAY_WEBHOOK_SECRET=/{print "  webhook secret: "length($2)" chars"}' "$E"
echo "  backup: $BAK"

cat <<BANNER

=====================================================================
  NOW ADD THE WEBHOOK IN THE RAZORPAY DASHBOARD
  Settings -> Webhooks -> Add New Webhook

  URL     https://fleets.zeniafleets.com/website/razorpay_webhook
  Event   payment.captured        (that one only)
  Secret  $WSEC

  Copy the secret above into the dashboard now — this is the only
  time it is shown. Do NOT paste this output into a chat window.
=====================================================================
BANNER
