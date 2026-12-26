#!/bin/zsh
# Puts the server online: the migrations that are missing there, then all functions, then a look at what answers, then a tag.
#   server/deploy.sh --dry-run       shows what would go since the last tag, by git alone. Changes nothing, asks the live server nothing
#   server/deploy.sh                 asks the live database what it has, shows it, and goes after a typed yes. Real people use it
#   server/deploy.sh --check [url]   only asks the live functions (or those at url) whether they answer as they should
# Needs `supabase login` once. No secret passes through here: the CLI keeps its own login.
set -euo pipefail
cd "${0:A:h}"

config=supabase/functions/_shared/ryme.json
url=$(sed -n 's/.*"server": "\(.*\)",*/\1/p' $config)

# Nobody gives a proof here, so each function has to be up, say no, and say it in its own word. Nothing is counted or written by these.
check() {
  local bad=0 method place body want got
  while IFS='|' read -r method place body want; do
    got=$(curl -sS -m 20 -X "$method" "$1/functions/v1/$place" -H 'Content-Type: application/json' ${body:+-d "$body"} -w ' %{http_code}' 2>&1) || true
    if [[ $got == "$want" ]]; then echo "  ok   $place"; else echo "  BAD  $place: wanted $want, got ${got[1,200]}"; bad=1; fi
  done <<'ASK'
POST|device/nothing|{}|{"error":"not_found"} 404
GET|relay/v1/signature/nothing?signing_algo=ed25519||{"error":"device"} 401
POST|look|{}|{"error":"malformed"} 403
POST|points/claim|{}|{"error":"malformed"} 400
POST|book/put|{}|{"error":"malformed"} 400
POST|daily|{}|{"error":"not_found"} 404
GET|numbers||{"error":"login"} 401
ASK
  return $bad
}

is_dry=
case ${1:-} in
  "") ;;
  --dry-run) is_dry=1 ;;
  --check) echo "Asking ${2:-$url}"; check "${2:-$url}"; exit ;;
  *) echo "Unknown: $1. See the top of $0" >&2; exit 2 ;;
esac

# What stands in the way of a deploy. A dry run names it and goes on.
is_stopped=
stop() {
  echo "Refused: $1" >&2
  is_stopped=1
  [[ -n $is_dry ]] || exit 1
}

git fetch --quiet --tags origin main
dirty=$(git status --porcelain -- .)
[[ -z $dirty ]] || stop "server/ has changes that are not committed:
$dirty"
if ! git merge-base --is-ancestor HEAD origin/main; then stop "$(git rev-parse --short HEAD) is not on GitHub's main. Merge and push first."
elif ! git diff --quiet HEAD origin/main -- .; then stop "main has newer server changes than this folder. Pull first, or they would be taken back."
fi

# Every package the functions bring in is the one deno.lock names, byte for byte. Supabase fetches them again by itself, so the versions in the code are exact too.
deno task --quiet check 2>/dev/null || stop "the functions do not type check with the packages in deno.lock. See: deno task check"

ref=${${url#https://}%%.*}
# One from days ahead was not left by a deploy, and would say for good that there is nothing to put online.
last=$(git tag --list 'server-*' --merged HEAD --sort=-refname | awk -v most="server-$(date -v+1d +%Y%m%d-%H%M)" '$0 <= most' | head -1)
every=(supabase/functions/[a-z]*(/:t))
if [[ -z $last ]]; then changed=($every)
else
  touched=$(git diff --name-only --relative "$last" HEAD -- supabase)
  if grep -qE '^supabase/(config\.toml|functions/_shared/)' <<< "$touched"; then changed=($every)
  else changed=(${(f)"$(sed -n 's#^supabase/functions/\([^/]*\)/.*#\1#p' <<< "$touched" | sort -u)"})
  fi
fi

# What the database lacks. Only the database knows, but asking makes the CLI a login there for some minutes, so a dry run takes git's word.
files=(supabase/migrations/*.sql(:t))
edited=${last:+$(git diff --name-only --diff-filter=MDR --relative "$last" HEAD -- supabase/migrations)}
[[ -z $edited ]] || stop "a migration that is live already was changed. Write a new one instead: $edited"
if [[ -n $is_dry ]]; then
  source="not in the last tag"
  missing=($files)
  [[ -z $last ]] || missing=(${(f)"$(git diff --name-only --diff-filter=A --relative "$last" HEAD -- supabase/migrations)"})
  missing=(${missing:t})
else
  source="not applied yet"
  applied=($(supabase db query --linked --project-ref "$ref" --workdir "$PWD" --agent no -o json 'select version from supabase_migrations.schema_migrations' | grep -oE '\b[0-9]{14}\b' | sort)) || true
  (( $#applied )) || { echo "The live database names no migration. That can't be right, so nothing goes. Logged in? supabase login" >&2; exit 1 }
  missing=()
  for file in $files; do (( ${applied[(Ie)${file%%_*}]} )) || missing+=($file); done
  for version in $applied; do [[ -n ${(M)files:#${version}_*} ]] || stop "the live database has a migration that is not in this folder: $version"; done
fi

echo "Project     $ref"
echo "Commit      $(git log -1 --format='%h %s')"
echo "Last tag    ${last:-none, so every function counts as changed}"
echo "Migrations  ${#files} here, ${#missing} $source"
for name in $missing; do echo "            $name"; done
echo "Functions   ${#changed} of ${#every} changed${changed:+: $changed}"

if (( ! $#missing && ! $#changed )); then echo "Nothing to put online."; exit ${is_stopped:-0}; fi
if [[ -n $is_dry ]]; then
  echo "Dry run: nothing was changed. A deploy would push the migrations, then all ${#every} functions, check them, and tag the commit."
  exit ${is_stopped:-0}
fi

read "answer?This is the live server with real people on it. Type yes to go: " || true
[[ ${answer:-} == yes ]] || { echo "Nothing was changed."; exit 1 }

# The database first: the functions from before work with the newer one, and new functions may call what only it has.
if (( $#missing )); then supabase db push --linked --project-ref "$ref" --workdir "$PWD" --yes; fi
supabase functions deploy --project-ref "$ref" --workdir "$PWD"

echo "Asking $url"
if ! check "$url"; then
  echo "NOT TAGGED. The new functions are up and something answers wrong: read the logs of that function in Supabase's dashboard." >&2
  echo "Back: revert the commit on main and run this again. A migration is never taken back, it gets a new one after it." >&2
  exit 1
fi
tag=server-$(date +%Y%m%d-%H%M)
git tag "$tag"
git push --quiet origin "$tag"
echo "Live: $tag, $(git rev-parse --short HEAD)"
