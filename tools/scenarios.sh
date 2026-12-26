#!/bin/bash
# Walks every agent scenario on a simulator, with a picture and a line for each.
#   tools/scenarios.sh <simulator id> <folder for the pictures> [derived data folder]
# The live half makes a throwaway wallet that holds nothing, so the simulator's Keychain is emptied before and after.
set -u
sim=$1 out=$2; mkdir -p "$out" && out=$(cd "$out" && pwd) || exit 1
root=$(cd "$(dirname "$0")/.." && pwd) data=${3:-$root/.build/dd}
app=$(sed -n 's/.*PRODUCT_BUNDLE_IDENTIFIER: //p' "$root/project.yml")
project=(-project "$root/Ryme.xcodeproj" -scheme Ryme -destination "id=$sim" -derivedDataPath "$data")
xcodegen generate -q --spec "$root/project.yml" --project "$root"
xcodebuild build-for-testing "${project[@]}" -quiet >"$out/build.log" 2>&1 || { grep error: "$out/build.log"; exit 1; }
new_phone() { xcrun simctl uninstall "$sim" "$app"; xcrun simctl keychain "$sim" reset; }
# The simulator's pretend face, as in live-walk.sh.
bio() { xcrun simctl spawn "$sim" notifyutil "$@" >/dev/null; }
enrolled() { bio -s com.apple.BiometricKit.enrollmentChanged "$1"; bio -p com.apple.BiometricKit.enrollmentChanged; }
for half in ${HALVES:-testSample testLive testLivePrice testLiveFace}; do
    [ "$half" = testSample ] || new_phone
    if [ "$half" = testLiveFace ]; then
        enrolled 1
        while true; do bio -p com.apple.BiometricKit_Sim.pearl.nomatch; sleep 1.5; done & wrong=$!
    fi
    TEST_RUNNER_SCENARIOS="$out" xcodebuild test-without-building "${project[@]}" -only-testing:"RymeUITests/ScenarioTests/$half" >"$out/$half.log" 2>&1
    if [ "$half" = testLiveFace ]; then kill "$wrong"; wait "$wrong" 2>/dev/null; enrolled 0; fi
    grep -E "^SCENARIO" "$out/$half.log" | tee "$out/$half.txt"
    grep -E "Test Case.*(passed|failed)|error:" "$out/$half.log" | sed -E 's/.*RymeUITests\.//' | cut -c1-220
done
new_phone
