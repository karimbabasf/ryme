#!/bin/zsh
# Exports with App Store signing, uploads, and tags the commit ios-<build>. The build goes to the internal group "Ryme team" once Apple has processed it.
set -euo pipefail
cd "${0:A:h}/.."
# What archive.sh wrote down beside the archive: the build and its commit. HEAD may have moved on since.
read -r BUILD COMMIT < ship/out/build.txt
source ship/.env
xcodebuild -exportArchive -archivePath ship/out/Ryme.xcarchive -exportOptionsPlist ship/ExportOptions.plist \
  -exportPath ship/out/export -allowProvisioningUpdates \
  -authenticationKeyPath "$ASC_KEY_PATH" -authenticationKeyID "$ASC_KEY_ID" -authenticationKeyIssuerID "$ASC_ISSUER_ID"
git tag "ios-$BUILD" "$COMMIT"
git push --quiet origin "ios-$BUILD"
echo "uploaded $BUILD of $COMMIT, tagged ios-$BUILD: App Store Connect > Ryme Wallet > TestFlight"
