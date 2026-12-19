#!/bin/sh
set -eu

set -- --mac --arm64 --publish never -c.mac.forceCodeSigning=true
# The app only links to GitHub Releases. Keep latest-mac.yml for compatibility.
if [ -z "${ELECTRON_BUILDER_UPDATE_SIGN_KEY:-}${ELECTRON_BUILDER_UPDATE_SIGN_KEY_FILE:-}" ]; then
  set -- "$@" -c.mac.updateManifest=false
fi
# Empty GitHub secrets must not be interpreted as a certificate or Apple ID.
if [ -n "${CSC_LINK:-}" ]; then
  export CSC_IDENTITY_AUTO_DISCOVERY=true
  if [ -z "${APPLE_ID:-}${APPLE_API_KEY:-}${APPLE_KEYCHAIN_PROFILE:-}" ]; then
    set -- "$@" -c.mac.notarize=false
  fi
else
  unset CSC_LINK CSC_KEY_PASSWORD CSC_NAME CSC_KEYCHAIN
  export CSC_IDENTITY_AUTO_DISCOVERY=false
  # electron-builder treats '-' as a certificate name filter before falling back to ad hoc.
  set -- "$@" -c.mac.sign=build/adhoc-sign.mjs -c.mac.notarize=false
fi
if [ -z "${APPLE_ID:-}" ]; then
  unset APPLE_ID APPLE_APP_SPECIFIC_PASSWORD APPLE_TEAM_ID
fi
exec electron-builder "$@"
