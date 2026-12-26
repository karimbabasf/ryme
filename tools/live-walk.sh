#!/bin/bash
# Walks the live app on mainnet with a throwaway wallet that holds nothing, so no money can move. Use a simulator of your
# own: its Keychain is emptied.
#   tools/live-walk.sh <simulator id> <folder for the pictures> [derived data folder]
set -u
sim=$1 out=$2 data=${3:-build/live}
cd "$(dirname "$0")/.." && mkdir -p "$out" || exit 1
app=$(sed -n 's/.*PRODUCT_BUNDLE_IDENTIFIER: //p' project.yml)
project=(-project Ryme.xcodeproj -scheme Ryme -destination "id=$sim" -derivedDataPath "$data")

xcodebuild build-for-testing "${project[@]}" -quiet || exit 1

step() {
    TEST_RUNNER_LIVE="$out" xcodebuild test-without-building "${project[@]}" -only-testing:"RymeUITests/LiveWalkTests/$1" 2>&1 |
        grep -E "^WALK|error:|Test Case.*(passed|failed)|never showed" | sed -E "s/.*RymeUITests\.//"
}
delete_app() { xcrun simctl uninstall "$sim" "$app"; }
new_phone() { delete_app; xcrun simctl keychain "$sim" reset; }

# Booted from here on. xcodebuild shuts down what it booted itself, and then an app is not deleted between two steps.
xcrun simctl boot "$sim" 2> /dev/null
xcrun simctl bootstatus "$sim" > /dev/null

new_phone
step test1Make
step test2Memo
step test3SwapItCannotAfford
step test4SendItCannotAfford
step test4bKilledThenTriedAgain
delete_app
step test5Reinstalled
new_phone
step test6Restored
rm -f "$out/throwaway.json"

# The simulator's pretend face. It answers the prompts the app puts up. Only a phone shows that the Keychain needs it.
bio() { xcrun simctl spawn "$sim" notifyutil "$@" > /dev/null; }
enrolled() { bio -s com.apple.BiometricKit.enrollmentChanged "$1"; bio -p com.apple.BiometricKit.enrollmentChanged; }
answering() { while true; do bio -p "com.apple.BiometricKit_Sim.pearl.$1"; sleep 1.5; done & answers=$!; }

new_phone
enrolled 1
answering match
step test7FaceIDSignsAndOpens
kill $answers
answering nomatch
step test8AWrongFaceAsksForThePassword
kill $answers
enrolled 0
new_phone
