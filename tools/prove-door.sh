#!/bin/zsh
# Proves the agent's real way to a real model: the machine's proof, one locked call with tools, ten streamed answers against the clock, then the sixty
# prompts with the follow-ups and the attacks, and a score. It asks NEAR AI directly, so it needs a key of its own with a little money on it (about
# $0.15 a run). The key is read from the environment, never looked for and never shown:
#
#   NEARAI_API_KEY=... tools/prove-door.sh            all of it, about 15 minutes
#   NEARAI_API_KEY=... tools/prove-door.sh call       only the proof, the call and the clock, about a minute
#
# DEVICE is the simulator to run on, by name. "Ryme Brain" unless told otherwise.
cd "${0:a:h}/.." || exit 1
if [[ -z $NEARAI_API_KEY ]]; then echo "NEARAI_API_KEY is empty. Put it in front: NEARAI_API_KEY=... $0" >&2; exit 2; fi
log=$(mktemp -t prove-door) ; trap 'rm -f $log' EXIT
tests=RymeTests/EvalTests ; [[ $1 == call ]] && tests='RymeTests/EvalTests/a1_theRealCall()'
[[ -d Ryme.xcodeproj ]] || xcodegen generate >/dev/null
TEST_RUNNER_RYME_EVALS=1 TEST_RUNNER_NEARAI_API_KEY=$NEARAI_API_KEY xcodebuild test -project Ryme.xcodeproj -scheme Ryme \
  -destination "platform=iOS Simulator,name=${DEVICE:-Ryme Brain}" -derivedDataPath .build/dd -only-testing:$tests 2>&1 | tee $log | grep --line-buffered -o 'LIVE .*'
code=${pipestatus[1]}
echo
if [[ $code == 0 ]]; then echo "PROVEN"; else
  echo "NOT PROVEN. What went wrong:"
  # Not a line with the key in it, whatever printed it.
  grep -F -v -- "$NEARAI_API_KEY" $log | grep -E 'error:|recorded an issue|Caught error' | sort -u | cut -c1-240 | head -12
  echo "\"busy\" on the first call means NEAR said no: no money on the key (402), or not a key (401)."
fi
exit $code
