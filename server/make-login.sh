#!/bin/zsh
# Makes the one login for the numbers page. The password is made here and goes into the Keychain as "ryme-numbers-login", never on the screen.
#   NUMBERS_EMAIL=you@example.com server/make-login.sh
cd "${0:a:h}" || exit 1
[[ -n $NUMBERS_EMAIL ]] || { echo "Put your address in front: NUMBERS_EMAIL=... $0" >&2; exit 2 }
url=$(sed -n 's/.*"server": "\(.*\)",*/\1/p' supabase/functions/_shared/ryme.json)
password=$(openssl rand -base64 24)
code=$(printf '{"email":"%s","password":"%s","email_confirm":true}' "$NUMBERS_EMAIL" "$password" |
  curl -s -o /dev/null -w '%{http_code}' "$url/auth/v1/admin/users" -H "apikey: $(security find-generic-password -s ryme-supabase-secret -a ryme -w)" -H 'Content-Type: application/json' -d @-)
[[ $code == 200 ]] || { echo "Not made ($code). 422 means it is there already."; exit 1 }
security add-generic-password -U -s ryme-numbers-login -a "$NUMBERS_EMAIL" -w "$password"
printf %s "$password" | pbcopy
echo "Made. The password is in your Keychain and on the clipboard."
