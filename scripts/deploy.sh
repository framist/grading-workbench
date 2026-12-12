#!/usr/bin/env bash
# Run with Bash (Git Bash on Windows).
set -euo pipefail

usage() { echo "Usage: bash scripts/deploy.sh [--dry-run] vX.Y.Z"; }
dry_run=false
if [[ ${1:-} == --help ]]; then usage; exit 0; fi
if [[ ${1:-} == --dry-run ]]; then dry_run=true; shift; fi
if [[ $# != 1 || ! $1 =~ ^v[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.-]+)?$ ]]; then
  usage >&2; exit 2
fi
tag=$1
scripts=$(cd "$(dirname "$0")" && pwd)
commit=$(git -C "$scripts/.." rev-parse --verify "refs/tags/$tag^{commit}")
host=framist.top
site=https://grading.framist.top
ssh_opts=(-o BatchMode=yes -o StrictHostKeyChecking=yes -o ConnectTimeout=15)
temp_root=$(cd "${TMPDIR:-/tmp}" && pwd -P)
work=$(mktemp -d "$temp_root/grading-deploy.XXXXXXXX")
remote_work=
cleanup() {
  cd /
  if [[ $remote_work =~ ^/tmp/grading-deploy\.[A-Za-z0-9]{8}$ ]]; then
    ssh "${ssh_opts[@]}" "$host" "rm -f '$remote_work/release.tgz' '$remote_work/checksums' && rmdir '$remote_work'" ||
      echo "Check temporary directory on $host: $remote_work" >&2
  fi
  if [[ $(dirname "$work") == "$temp_root" && $(basename "$work") =~ ^grading-deploy\.[A-Za-z0-9]{8}$ && ! -L $work ]]; then
    rm -rf -- "$work"
  fi
}
trap cleanup EXIT

echo "Building $tag ($commit)"
mkdir "$work/source"
git -C "$scripts/.." archive "$commit" | tar -xf - -C "$work/source"
cd "$work/source"
npm ci --include=dev --no-audit --no-fund
npm test
npm run build
cd dist
test -s index.html && test -s demo/practice.pdf && test -s demo/mixed.pdf && test -s demo/mixed-results.json || exit 1
shopt -s nullglob
workers=(assets/pdf.worker*.mjs)
[[ ${#workers[@]} == 1 ]] || { echo "Expected one PDF worker" >&2; exit 1; }
find . -type f -print0 | LC_ALL=C sort -z | xargs -0 sha256sum -b > "$work/checksums"
tar -czf "$work/release.tgz" .
cd "$work"
digest=$(sha256sum -b release.tgz)
digest=${digest%% *}
if $dry_run; then echo "Dry run passed: $tag $commit (archive SHA-256 $digest)"; exit 0; fi

remote_work=$(ssh "${ssh_opts[@]}" "$host" 'mktemp -d /tmp/grading-deploy.XXXXXXXX')
[[ $remote_work =~ ^/tmp/grading-deploy\.[A-Za-z0-9]{8}$ ]] || { echo "Unexpected staging path" >&2; exit 1; }
scp "${ssh_opts[@]}" release.tgz checksums "$host:$remote_work/"
# Pass remote paths inside a single command, also when using Git Bash on Windows.
ssh "${ssh_opts[@]}" "$host" "bash -s -- '$tag' '$commit' '$digest' '$remote_work'" < "$scripts/deploy-activate.sh"

curl_opts=(--silent --show-error --connect-timeout 10 --max-time 45)
redirect=$(curl "${curl_opts[@]}" -o /dev/null -w '%{http_code} %{redirect_url}' http://grading.framist.top/)
[[ $redirect == "301 $site/" ]] || { echo "Unexpected public redirect: $redirect" >&2; exit 1; }
cd source/dist
while IFS= read -r -d '' path; do
  url="$site/${path%index.html}"
  mime=$(curl "${curl_opts[@]}" --fail -o "$work/public-response" -w '%{content_type}' "$url")
  cmp "$work/public-response" "$path"
  if [[ $path == *.mjs && $mime != *javascript* ]]; then echo "Unexpected worker MIME: $mime" >&2; exit 1; fi
done < <(printf '%s\0' index.html */index.html favicon.svg; find assets demo -type f -print0)
echo "Verified $site/ at $tag ($commit)"
