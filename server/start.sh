#!/bin/zsh
# Runs the server on this Mac with a fresh database. Pretend outside services come with the tests. Pass "real" to ask the real 1Click and NEAR.
cd "${0:a:h}"
if [[ $1 == real ]]; then echo "# The real services" > supabase/functions/.env; else cp tests/live/functions.env supabase/functions/.env; fi
supabase stop --no-backup </dev/null >/dev/null 2>&1
supabase start </dev/null
