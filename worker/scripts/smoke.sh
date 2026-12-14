#!/usr/bin/env bash
# Acceptance evidence for the OCR Worker guardrails. Usage:
#   scripts/smoke.sh <WORKER_URL> [ORIGIN] [TOKEN]
# WORKER_URL e.g. https://electricity-split-ocr.<subdomain>.workers.dev or http://localhost:8787
# ORIGIN defaults to https://huan0925.github.io. TOKEN is a Turnstile token; with the public test
# secret (1x...AA) any dummy token passes. A real token is single-use, so the "normal" checks need
# fresh tokens or the test secret. Photos: METER_PHOTO / BILL_PHOTO env vars (JPEG/PNG paths).
set -u
URL=${1:?worker url}; ORIGIN=${2:-https://huan0925.github.io}; TOKEN=${3:-XXXX.DUMMY.TOKEN.XXXX}
TMP=$(mktemp -d); trap 'rm -rf "$TMP"' EXIT
head -c 1100000 /dev/urandom > "$TMP/big.jpg"; printf '\xff\xd8\xff' | dd of="$TMP/big.jpg" conv=notrunc 2>/dev/null
printf '%%PDF-1.7 not an image' > "$TMP/doc.jpg"
printf '\xff\xd8\xff\xe0tiny' > "$TMP/tiny.jpg"

post() { # label, then curl form args
  local label=$1; shift
  local out; out=$(curl -s -o "$TMP/body" -w '%{http_code}' -H "Origin: $ORIGIN" "$@" "$URL/ocr")
  printf '%-34s %s %s\n' "$label" "$out" "$(head -c 160 "$TMP/body")"
}

echo "== guardrails =="
printf '%-34s %s\n' "no Origin (plain curl)" "$(curl -s -o /dev/null -w '%{http_code}' --form-string mode=meter -F "image=@$TMP/tiny.jpg" --form-string "token=$TOKEN" "$URL/ocr")"
post "no Turnstile token"   --form-string mode=meter -F "image=@$TMP/tiny.jpg"
post "bad Turnstile token"  --form-string mode=meter -F "image=@$TMP/tiny.jpg" --form-string token=bad
post "mode=prompt"          --form-string mode=prompt -F "image=@$TMP/tiny.jpg" --form-string "token=$TOKEN"
post "not an image"         --form-string mode=meter -F "image=@$TMP/doc.jpg;type=image/jpeg" --form-string "token=$TOKEN"
post "1.1MB file"           --form-string mode=meter -F "image=@$TMP/big.jpg;type=image/jpeg" --form-string "token=$TOKEN"
if [ -n "${METER_PHOTO:-}" ]; then post "meter photo" --form-string mode=meter -F "image=@$METER_PHOTO" --form-string "token=$TOKEN"; fi
if [ -n "${BILL_PHOTO:-}" ]; then post "bill photo" --form-string mode=bill -F "image=@$BILL_PHOTO" --form-string "token=$TOKEN"; fi
echo "== same IP, 7 quick calls (expect 429 once over 5/min) =="
for i in 1 2 3 4 5 6 7; do post "burst $i" --form-string mode=meter -F "image=@$TMP/tiny.jpg" --form-string "token=$TOKEN"; done
