#!/bin/zsh
# Proves that the iPhone's code and the Telegram app's engine keep one book of moves: each writes moves of every kind to the server on this Mac, and the other reads them field by
# field. Money, prices and chains are made up on both sides, and nothing but 127.0.0.1 is asked for the book.
#
#   (cd server && ./start.sh) && (cd telegram && npm ci) && tools/prove-book.sh <simulator id> [derived data folder]
set -u
cd "${0:a:h}/.." || exit 1
sim=${1:?simulator id} data=${2:-.build/dd} at=http://127.0.0.1:57321 folder=$(mktemp -d -t prove-book) venue=$(openssl rand -hex 32)
curl -sf -o /dev/null -X POST -d '{}' $at/functions/v1/book/code || { echo "No server on this Mac. Start it: cd server && ./start.sh"; exit 2; }
xcodegen generate -q
xcodebuild build-for-testing -project Ryme.xcodeproj -scheme Ryme -destination "id=$sim" -derivedDataPath "$data" -quiet > $folder/build.log 2>&1 || { grep error: $folder/build.log; exit 1; }
# Each side leaves a mark when it is over, so that the other one doesn't wait for it.
(BOOK_VENUE=$venue BOOK_FOLDER=$folder BOOK_SERVER=$at telegram/node_modules/.bin/vitest run --root . --dir tools --globals tools/book-telegram.test.ts > $folder/telegram.log 2>&1; code=$?; touch $folder/telegram.over; exit $code) &
telegram=$!
TEST_RUNNER_RYME_VENUE=$venue TEST_RUNNER_RYME_SERVER=$at TEST_RUNNER_RYME_BOOK=$folder xcodebuild test-without-building -project Ryme.xcodeproj -scheme Ryme -destination "id=$sim" -derivedDataPath "$data" \
  -only-testing:RymeTests/BookLiveTests > $folder/iphone.log 2>&1
iphone=$?; touch $folder/iphone.over
wait $telegram; code=$?
grep -hE "^IPHONE |Test run with|Tests  " $folder/telegram.log $folder/iphone.log
if [[ $code == 0 && $iphone == 0 ]]; then echo "PROVEN"; exit 0; fi
echo "NOT PROVEN. Everything is in $folder"
grep -hE "✘|error:|AssertionError|FAIL" $folder/iphone.log $folder/telegram.log | cut -c1-300 | head -12
exit 1
