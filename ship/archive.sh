#!/bin/zsh
# Signed Release archive. ship/.env, which git never sees, sets ASC_KEY_ID, ASC_ISSUER_ID and ASC_KEY_PATH: an App Store Connect key.
set -euo pipefail
cd "${0:A:h}/.."
[[ -z "$(git status --porcelain)" ]] || { echo "refusing: uncommitted changes, so nobody could say what is in the build"; exit 1; }
git fetch --quiet origin main
git merge-base --is-ancestor HEAD origin/main || { echo "refusing: $(git rev-parse --short HEAD) is not on GitHub's main. Merge and push first."; exit 1; }
BUILD="${BUILD:-$(date +%Y%m%d%H%M)}"
COMMIT="$(git rev-parse --short HEAD)"
source ship/.env
xcodegen generate -q
xcodebuild -project Ryme.xcodeproj -scheme Ryme -configuration Release \
  -destination 'generic/platform=iOS' -archivePath ship/out/Ryme.xcarchive \
  -allowProvisioningUpdates -authenticationKeyPath "$ASC_KEY_PATH" -authenticationKeyID "$ASC_KEY_ID" -authenticationKeyIssuerID "$ASC_ISSUER_ID" \
  CURRENT_PROJECT_VERSION="$BUILD" archive -quiet
echo "$BUILD $COMMIT" > ship/out/build.txt
echo "archived build $BUILD of $COMMIT: ship/out/Ryme.xcarchive"
