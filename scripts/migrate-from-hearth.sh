#!/usr/bin/env bash
#
# Move an existing Hearth installation to Oriel, keeping its household data.
#
#   curl -fsSL https://raw.githubusercontent.com/johndelong/oriel/main/scripts/migrate-from-hearth.sh | bash
#   ./migrate-from-hearth.sh [old-install-dir] [release-tag]
#
# Copies the data volume rather than moving it: the old volume and a tarball of
# it are left behind, so nothing here destroys data. Once Oriel is running, the
# printed `docker volume rm` is the only step that discards the old copy.

set -euo pipefail

OLD_DIR="${1:-$HOME/hearth}"
TAG="${2:-}"
NEW_DIR="${ORIEL_DIR:-$HOME/oriel}"
REPO="${ORIEL_REPO:-johndelong/oriel}"
IMAGE="${ORIEL_IMAGE:-ghcr.io/johndelong/oriel}"
NEW_VOLUME="oriel-data"
BACKUP_DIR="$HOME/oriel-migration-$(date +%Y%m%d-%H%M%S)"
RAW="https://raw.githubusercontent.com/${REPO}/main"
# ORIEL_SOURCE=/path/to/checkout copies the install files from there instead.

info() { printf '\033[36m==>\033[0m %s\n' "$*"; }
fail() { printf '\033[31m==>\033[0m %s\n' "$*" >&2; exit 1; }

command -v docker >/dev/null || fail "docker not found"
docker info >/dev/null 2>&1 || fail "Docker is not running"
[ -f "$OLD_DIR/docker-compose.yml" ] || fail "No Hearth install at $OLD_DIR (pass its directory as the first argument)"
[ ! -e "$NEW_DIR" ] || fail "$NEW_DIR already exists; move it aside or set ORIEL_DIR"
! docker volume inspect "$NEW_VOLUME" >/dev/null 2>&1 || fail "Volume $NEW_VOLUME already exists; remove it if it is left from a failed attempt"

# The volume the running container actually uses, whatever compose named it.
OLD_VOLUME="$(docker inspect hearth --format '{{range .Mounts}}{{if eq .Destination "/data"}}{{.Name}}{{end}}{{end}}' 2>/dev/null || true)"
if [ -z "$OLD_VOLUME" ]; then
  candidates="$(docker volume ls --format '{{.Name}}' | grep -E '(^|_)hearth-data$' || true)"
  [ "$(printf '%s\n' "$candidates" | grep -c .)" = 1 ] || fail "Could not tell which volume holds the data: ${candidates:-none found}"
  OLD_VOLUME="$candidates"
fi
info "Household data is in volume $OLD_VOLUME"

if [ -z "$TAG" ]; then
  TAG="$(curl -fsSL --max-time 10 "https://api.github.com/repos/${REPO}/releases/latest" |
    sed -n 's/.*"tag_name"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' | head -n1)"
  [ -n "$TAG" ] || fail "Could not find the newest release of $REPO"
fi

# Pull before stopping anything, so a missing image leaves Hearth running.
info "Pulling $IMAGE:$TAG"
docker pull --quiet "$IMAGE:$TAG" >/dev/null || fail "Could not pull $IMAGE:$TAG; Hearth is still running"

mkdir -p "$BACKUP_DIR"
cp "$OLD_DIR/docker-compose.yml" "$OLD_DIR/.env" "$BACKUP_DIR/" 2>/dev/null || true

info "Stopping Hearth"
(cd "$OLD_DIR" && docker compose down) || fail "Could not stop Hearth"

# SQLite is only consistent with the server stopped, so copy after `down`.
info "Backing up $OLD_VOLUME to $BACKUP_DIR/data.tar.gz"
docker run --rm --user root --entrypoint sh \
  -v "$OLD_VOLUME:/from:ro" -v "$BACKUP_DIR:/to" "$IMAGE:$TAG" \
  -c 'tar czf /to/data.tar.gz -C /from .' || fail "Backup failed; restart Hearth with: cd $OLD_DIR && docker compose up -d"

info "Copying data into $NEW_VOLUME"
# Labelled as compose would label it, so compose adopts it without a warning.
docker volume create --label com.docker.compose.project=oriel \
  --label com.docker.compose.volume=oriel-data "$NEW_VOLUME" >/dev/null
docker run --rm --user root --entrypoint sh \
  -v "$OLD_VOLUME:/from:ro" -v "$NEW_VOLUME:/to" "$IMAGE:$TAG" \
  -c 'cp -a /from/. /to/' || fail "Copy failed; restart Hearth with: cd $OLD_DIR && docker compose up -d"

info "Moving $OLD_DIR to $NEW_DIR"
mv "$OLD_DIR" "$NEW_DIR"
[ ! -d "$NEW_DIR/.hearth-control" ] || mv "$NEW_DIR/.hearth-control" "$NEW_DIR/.oriel-control"

info "Downloading Oriel's install files"
mkdir -p "$NEW_DIR/scripts/updater"
for file in docker-compose.yml .env.example scripts/update.sh scripts/install-updater.sh scripts/updater/com.oriel.updater.plist; do
  if [ -n "${ORIEL_SOURCE:-}" ]; then
    cp "$ORIEL_SOURCE/$file" "$NEW_DIR/$file"
  else
    curl -fsSL "${RAW}/${file}" -o "${NEW_DIR}/${file}" || fail "Could not download ${file}"
  fi
done
rm -f "$NEW_DIR/scripts/updater/com.hearth.updater.plist"
chmod +x "$NEW_DIR/scripts/update.sh" "$NEW_DIR/scripts/install-updater.sh"

# Keep every setting; only the names that changed are rewritten.
if [ -f "$NEW_DIR/.env" ]; then
  sed -i.bak \
    -e 's|johndelong/hearth|johndelong/oriel|g' \
    -e 's|^\([[:space:]]*#*[[:space:]]*\)HEARTH_IMAGE=|\1ORIEL_IMAGE=|' \
    -e 's|^\([[:space:]]*#*[[:space:]]*\)HEARTH_CONTROL_DIR=|\1ORIEL_CONTROL_DIR=|' \
    -e 's|\.hearth-control|.oriel-control|g' \
    "$NEW_DIR/.env"
  rm -f "$NEW_DIR/.env.bak"
fi

if [ "$(uname)" = "Darwin" ] && [ -f "$HOME/Library/LaunchAgents/com.hearth.updater.plist" ]; then
  info "Replacing the update agent"
  launchctl bootout "gui/$(id -u)/com.hearth.updater" 2>/dev/null || true
  rm -f "$HOME/Library/LaunchAgents/com.hearth.updater.plist"
  "$NEW_DIR/scripts/install-updater.sh"
fi

info "Starting Oriel $TAG"
"$NEW_DIR/scripts/update.sh" "$TAG"

cat <<DONE

Oriel is running from $NEW_DIR with the data copied into $NEW_VOLUME.

Kept, in case anything looks wrong:
  - the old volume: $OLD_VOLUME
  - a backup of it and the old settings: $BACKUP_DIR

Once Oriel looks right, discard the old copy with:

  docker volume rm $OLD_VOLUME

DONE
