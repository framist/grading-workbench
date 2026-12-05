#!/usr/bin/env bash
# Invoked on the ECS host by deploy.sh.
set -euo pipefail
tag=$1 commit=$2 digest=$3 upload=$4
root=/var/www/grading.framist.top
[[ $tag =~ ^v[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.-]+)?$ && $commit =~ ^[0-9a-f]{40}$ ]]
[[ $digest =~ ^[0-9a-f]{64}$ && $upload =~ ^/tmp/grading-deploy\.[A-Za-z0-9]{8}$ ]]
cd "$upload"
echo "$digest  release.tgz" | sha256sum -c -
manifest=$(sha256sum checksums)
release="$root/releases/$tag-${commit:0:12}-${manifest:0:12}"
exec 9>"$root/.deploy.lock"
flock -x 9
previous=$(readlink -e "$root/current")
[[ $(dirname "$previous") == "$root/releases" ]]
stage=$(mktemp -d "$root/releases/.deploy.XXXXXXXX")
trap 'rm -rf -- "$stage"' EXIT
if [[ ! -d $release ]]; then
  mkdir "$stage/site"
  tar --no-same-owner --no-same-permissions -xzf release.tgz -C "$stage/site"
  (cd "$stage/site" && sha256sum --quiet -c "$upload/checksums")
  find "$stage/site" -type d -exec chmod 0755 {} +
  find "$stage/site" -type f -exec chmod 0644 {} +
  mv -T "$stage/site" "$release"
else
  (cd "$release" && sha256sum --quiet -c "$upload/checksums")
fi
if [[ $previous != "$release" ]]; then
  # Old tabs may still request lazy chunks from the previous release.
  cp -aln "$previous/assets/." "$release/assets/"
  ln -s "$release" "$stage/current"
  mv -Tf "$stage/current" "$root/current"
fi
if ! curl --noproxy '*' --resolve grading.framist.top:443:127.0.0.1 --fail --silent --show-error \
    --connect-timeout 5 --max-time 20 https://grading.framist.top/ | cmp - "$release/index.html"; then
  ln -s "$previous" "$stage/restore"
  mv -Tf "$stage/restore" "$root/current"
  echo "Origin verification failed. Active directory: $previous" >&2
  exit 1
fi
printf 'Previous: %s\nActive:   %s\n' "$previous" "$release"
