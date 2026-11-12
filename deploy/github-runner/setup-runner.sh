#!/bin/bash
# One-time: install the GitHub Actions runner on Box B so pushes to main deploy.
# Run on the box as ubuntu, with a registration token (valid 1 hour) from:
#   gh api -X POST repos/PULPIT221090/zeniafleets/actions/runners/registration-token --jq .token
# Usage: bash setup-runner.sh <registration-token>
# The runner only connects OUT to GitHub; no inbound port and no SSH key in GitHub.
set -euo pipefail
TOKEN=${1:?registration token required}
REPO_URL=https://github.com/PULPIT221090/zeniafleets
DIR=/home/ubuntu/actions-runner-zeniafleets
mkdir -p "$DIR" && cd "$DIR"
if [ ! -f ./config.sh ]; then
  VER=$(curl -fsSL https://api.github.com/repos/actions/runner/releases/latest | grep -oE '"tag_name": *"v[0-9.]+"' | grep -oE '[0-9.]+')
  ARCH=$(uname -m); case "$ARCH" in x86_64) A=x64;; aarch64|arm64) A=arm64;; *) echo "unsupported arch $ARCH"; exit 1;; esac
  curl -fsSL -o runner.tgz "https://github.com/actions/runner/releases/download/v${VER}/actions-runner-linux-${A}-${VER}.tar.gz"
  tar xzf runner.tgz && rm runner.tgz
fi
./config.sh --unattended --replace --url "$REPO_URL" --token "$TOKEN" \
  --name zf-prod-box --labels zf-prod --work _work
sudo ./svc.sh install ubuntu
sudo ./svc.sh start
sudo ./svc.sh status | head -5
echo "Runner zf-prod-box is installed. Check: GitHub > zeniafleets > Settings > Actions > Runners."
