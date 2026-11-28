#!/usr/bin/env bash
# scripts/setup-electron-secrets.sh
#
# Configures GitHub repository secrets for the Electron desktop release workflow.
#
# Secrets set:
#   CSC_LINK          - Base64-encoded Windows Authenticode .p12 certificate (optional, empty = unsigned)
#   CSC_KEY_PASSWORD  - Password for the .p12 certificate (optional)
#   APPLE_ID          - Apple Developer account email (optional, empty = unsigned)
#   APPLE_ID_PASSWORD - Apple app-specific password (for notarization) (optional)
#   APPLE_TEAM_ID     - Apple Developer Team ID (optional)
#
# Defaults are empty placeholders = FREE path: builds unsigned installers.
# Users can still install by bypassing SmartScreen/Gatekeeper warnings manually.
#
# Usage: ./scripts/setup-electron-secrets.sh [repo]
#   repo: "owner/repo" (defaults to anjasta-tarigan/yggdrasil)

set -euo pipefail

REPO="${1:-anjasta-tarigan/yggdrasil}"

# Empty defaults = free unsigned build path.
declare -A SECRETS=(
  ["CSC_LINK"]=""
  ["CSC_KEY_PASSWORD"]=""
  ["APPLE_ID"]=""
  ["APPLE_ID_PASSWORD"]=""
  ["APPLE_TEAM_ID"]=""
)

echo "[Yggdrasil] Setting Electron release secrets on ${REPO}..."
echo "  Empty values = FREE path (unsigned installers). Users bypass warnings manually."

for secret in "${!SECRETS[@]}"; do
  value="${SECRETS[$secret]}"
  if gh secret set "${secret}" --repo "${REPO}" --body "${value}" 2>/dev/null; then
    if [ -z "${value}" ]; then
      echo "  ✓ ${secret} set (empty = unsigned/free)"
    else
      echo "  ✓ ${secret} set"
    fi
  else
    echo "  ✗ ${secret} failed (is gh authenticated? run: gh auth login)"
  fi
done

echo ""
echo "[Yggdrasil] Done. Verify with: gh secret list --repo ${REPO}"
echo ""
echo "FREE PATH (current):"
echo "  - All secrets are empty → unsigned installers on all platforms"
echo "  - Windows users: SmartScreen shows 'More info → Run anyway'"
echo "  - macOS users: Gatekeeper shows 'Open anyway' via right-click"
echo "  - Linux users: pacman -U --overwrite '*' works normally"
echo ""
echo "To upgrade to signed builds later (costs money):"
echo "  1. Windows: buy Authenticode cert (~$60-150/yr) → base64 it → set CSC_LINK + CSC_KEY_PASSWORD"
echo "  2. macOS: Apple Developer Program ($99/yr) → set APPLE_ID / APPLE_ID_PASSWORD / APPLE_TEAM_ID"
echo "  3. Tag a release: git tag v0.7.12 && git push origin v0.7.12"
echo "     (or use pnpm release, which pushes the tag for you)"
