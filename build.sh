#!/bin/bash
# Builds Cobrowser's image: the base (base/Dockerfile), then the rest
# (nas/Dockerfile).
#
#   ./build.sh                    build ghcr.io/cobrowser-ai/cobrowser:latest
#   IMAGE=my/cobrowser ./build.sh under a name of your own
#
# It does not push. `docker push` afterwards sends the image that you tried;
# building again makes another one, since each build is stamped with its time.
set -euo pipefail
cd "$(dirname "$0")"

IMAGE="${IMAGE:-ghcr.io/cobrowser-ai/cobrowser}"
BASE=cobrowser-base:local

docker build -t "$BASE" base

# The build's stamp, for the update notice on the user's page: when, from which
# commit, and the last 50 commits, so an older image can tell what is new to
# it. Public, as the image is, so only the subjects of commits that change
# something for a user go in; of the others just the hash.
COMMIT=$(git rev-parse --short=12 HEAD)
BUILT=$(date -u +%Y-%m-%dT%H:%M:%SZ)
CHANGES=$(git log -50 --abbrev=12 --format='%h %s' | sed -E '/^[0-9a-f]+ (feat|fix|perf|build)[(!:]/!s/ .*//')
if [ -n "$(git status --porcelain -- base mcp nas build.sh)" ]; then
  echo "Note: there are uncommitted changes. They are in the image, but not in the update notice's list of changes." >&2
fi
docker build --build-arg "BASE=$BASE" \
  --build-arg "BUILD_COMMIT=$COMMIT" --build-arg "BUILD_DATE=$BUILT" \
  --label "cobrowser.commit=$COMMIT" --label "cobrowser.built=$BUILT" \
  --label "cobrowser.changes=$CHANGES" \
  -t "$IMAGE:latest" -f nas/Dockerfile .
