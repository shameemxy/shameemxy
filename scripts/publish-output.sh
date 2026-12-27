#!/usr/bin/env bash
# Puts files at the root of the `output` branch without touching the checkout.
# Other files already on the branch are kept. Nothing is ever force-pushed.
# usage: publish-output.sh "<commit message>" <file>...
set -euo pipefail

message=$1
shift
for f in "$@"; do
  [ -s "$f" ] || { echo "Missing file: $f"; exit 1; }
done

export GIT_AUTHOR_NAME='github-actions[bot]'
export GIT_AUTHOR_EMAIL='41898282+github-actions[bot]@users.noreply.github.com'
export GIT_COMMITTER_NAME=$GIT_AUTHOR_NAME
export GIT_COMMITTER_EMAIL=$GIT_AUTHOR_EMAIL

scratch=$(mktemp -d)
trap 'rm -rf "$scratch"' EXIT

# Each attempt rebuilds the commit on the newest tip, so a rejected push (the
# other workflow got there first) is simply replayed with no conflicts.
for attempt in 1 2 3 4 5; do
  export GIT_INDEX_FILE="$scratch/index-$attempt"

  found=0
  git ls-remote --exit-code --heads origin output >/dev/null || found=$?
  case $found in
    0)
      git fetch -q --no-tags origin output
      parent=$(git rev-parse FETCH_HEAD)
      git read-tree "$parent"
      ;;
    2) # no output branch yet: start an orphan one
      parent=''
      git read-tree --empty
      ;;
    *)
      echo "Cannot reach the remote"
      exit 1
      ;;
  esac

  for f in "$@"; do
    blob=$(git hash-object -w --no-filters "$f")
    git update-index --add --cacheinfo "100644,$blob,$(basename "$f")"
  done
  tree=$(git write-tree)

  if [ -n "$parent" ] && [ "$tree" = "$(git rev-parse "$parent^{tree}")" ]; then
    echo "Nothing changed"
    exit 0
  fi

  commit=$(git commit-tree "$tree" ${parent:+-p "$parent"} -m "$message")
  if git push -q origin "$commit:refs/heads/output"; then
    echo "Published $commit"
    exit 0
  fi
  echo "Push rejected, attempt $attempt"
  sleep $((attempt * ${RETRY_SECONDS:-4}))
done

echo "Gave up after 5 attempts"
exit 1
