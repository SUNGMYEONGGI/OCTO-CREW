#!/bin/sh
set -eu

# Empty GitHub secrets must not be interpreted as a certificate or Apple ID.
set -- --mac --arm64 --publish never
if [ -n "${CSC_LINK:-}" ]; then
  export CSC_IDENTITY_AUTO_DISCOVERY=true
else
  unset CSC_LINK CSC_KEY_PASSWORD
  export CSC_IDENTITY_AUTO_DISCOVERY=false
  # v27 skips afterSign on unsigned builds. Request its built-in ad hoc signer.
  set -- "$@" -c.mac.sign.identity=- -c.mac.notarize=false
fi
if [ -z "${APPLE_ID:-}" ]; then
  unset APPLE_ID APPLE_APP_SPECIFIC_PASSWORD APPLE_TEAM_ID
fi
exec electron-builder "$@"
