#!/usr/bin/env bash
# Films the app's movements on a simulator and looks at every frame of them.
#   tools/motion.sh <simulator id> <out folder> [testHome testSend ...]   all of MotionTests without names
#   BUILT=1 in front of it skips the build.
# For each movement: a sheet of its frames, a curve of how much changed from frame to frame, and one line in <test>.txt.
# One smooth hump is right. Two humps are two clocks. A spike is a pop. Look at the sheet before you believe the line.
# A simulator can't show dropped frames: a phone can.
set -euo pipefail
cd "$(dirname "$0")/.."
SIM="${1:?simulator id}"; OUT="${2:?out folder}"; shift 2
TESTS=("$@"); [ ${#TESTS[@]} -gt 0 ] || TESTS=($(sed -n 's/.*func \(test[A-Za-z]*\)().*/\1/p' RymeUITests/MotionTests.swift))
mkdir -p "$OUT"
xcodegen generate -q
COMMON=(-project Ryme.xcodeproj -scheme Ryme -destination "id=$SIM" -derivedDataPath .build/dd)
xcrun simctl boot "$SIM" 2>/dev/null || true
xcrun simctl bootstatus "$SIM" >/dev/null
[ -n "${BUILT:-}" ] || xcodebuild build-for-testing "${COMMON[@]}" -quiet >"$OUT/build.log" 2>&1 || { grep -E "error:" "$OUT/build.log"; exit 1; }
for TEST in "${TESTS[@]}"; do
  xcrun simctl io "$SIM" recordVideo --codec=h264 --force "$OUT/$TEST.mp4" 2>"$OUT/$TEST.rec" & REC=$!
  until grep -q "Recording started" "$OUT/$TEST.rec"; do sleep 0.05; done
  TEST_RUNNER_MOTION=1 xcodebuild test-without-building "${COMMON[@]}" -only-testing:"RymeUITests/MotionTests/$TEST" >"$OUT/$TEST.log" 2>&1 || echo "$TEST did not finish, see $OUT/$TEST.log"
  kill -INT $REC; wait $REC || true
  uv run -q --with numpy --with pillow python tools/motion.py "$OUT" "$TEST"
done
