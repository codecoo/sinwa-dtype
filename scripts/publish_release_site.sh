#!/usr/bin/env bash
# Publish site/ from the checked-out release commit, preserving old download URLs.
set -euo pipefail
git fetch --no-tags origin gh-pages
parent=$(git rev-parse FETCH_HEAD)
index_dir=$(mktemp -d)
trap 'rmdir "$index_dir" 2>/dev/null || true' EXIT
export GIT_INDEX_FILE="$index_dir/index"
# Build an isolated tree from the published branch and overlay the release site.
git read-tree "$parent"
git ls-tree -r -z HEAD:site | git update-index -z --index-info
tree=$(git write-tree)
if [[ "$tree" != "$(git rev-parse "$parent^{tree}")" ]]; then
    commit=$(git -c user.name='Sinwa release' -c user.email='sinwa-release@users.noreply.github.com' \
      commit-tree "$tree" -p "$parent" -m "Sync website to ${TAG:?Set TAG to the published release}")
    git push origin "$commit:refs/heads/gh-pages"
fi
unlink "$GIT_INDEX_FILE"
