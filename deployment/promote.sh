#!/usr/bin/env bash
# Writes one commit to the `deploy` branch: deployment/kubernetes/ from the
# checked-out main commit, under base/, plus a kustomization that pins each
# image to the digest CI just built. Argo CD on the server syncs that branch.
#
# Run by .github/workflows/deploy.yml from a full clone of main:
#   deployment/promote.sh <api-image@sha256:...> <web-image@sha256:...>
#
# It never moves production backwards: if `deploy` was last written from a
# commit this one does not contain, it leaves the branch alone.
set -euo pipefail

if [ "$#" -ne 2 ]; then
  echo "usage: $0 <api-image@digest> <web-image@digest>" >&2
  exit 2
fi
api_image=$1
web_image=$2
for image in "$api_image" "$web_image"; do
  case "$image" in
    *@sha256:*) ;;
    *) echo "not pinned to a digest: $image" >&2; exit 2 ;;
  esac
done

branch=deploy
source_sha=$(git rev-parse HEAD)
workdir=$(mktemp -d)
trap 'git worktree remove --force "$workdir" >/dev/null 2>&1 || true' EXIT

if git fetch --quiet origin "$branch" 2>/dev/null; then
  git worktree add --quiet --detach "$workdir" FETCH_HEAD
  previous=$(cat "$workdir/SOURCE_COMMIT" 2>/dev/null || true)
  if [ "$previous" = "$source_sha" ]; then
    echo "$branch already deploys $source_sha; nothing to do."
    exit 0
  fi
  if [ -n "$previous" ] && ! git merge-base --is-ancestor "$previous" "$source_sha"; then
    echo "::notice title=deploy left alone::$branch deploys $previous, which $source_sha does not contain. Writing over it would move production backwards."
    exit 0
  fi
else
  # First deploy: the branch starts with no history of its own.
  rmdir "$workdir"
  git worktree add --quiet --orphan -b "$branch" "$workdir"
fi

find "$workdir" -mindepth 1 -maxdepth 1 ! -name .git -exec rm -rf {} +
cp -R deployment/kubernetes "$workdir/base"
echo "$source_sha" > "$workdir/SOURCE_COMMIT"
cat > "$workdir/kustomization.yaml" <<YAML
# Written by deployment/promote.sh from main@${source_sha}. Do not edit:
# change deployment/kubernetes/ on main instead. To roll back, follow
# "Rolling back a bad release" in deployment/README.md on main.
apiVersion: kustomize.config.k8s.io/v1beta1
kind: Kustomization
resources:
  - base
images:
  - name: ${api_image%@*}
    digest: ${api_image#*@}
  - name: ${web_image%@*}
    digest: ${web_image#*@}
YAML

cd "$workdir"
git add -A
if git diff --cached --quiet; then
  echo "$branch already matches main@$source_sha; nothing to push."
  exit 0
fi
git commit --quiet -m "deploy: main@${source_sha::7}"
git push --quiet origin "HEAD:refs/heads/$branch"
echo "$branch now deploys main@$source_sha; Argo CD rolls the cluster forward from here."
