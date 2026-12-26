#!/usr/bin/env bash
# One-command idempotent local dev setup for DaTe Platform (WSL Ubuntu / Linux / macOS).
#
# Standard setup (built-in default demo association):
#   curl -fsSL https://raw.githubusercontent.com/Datateknologerna-vid-Abo-Akademi/date-platform/main/scripts/setup-dev.sh | bash
#
# Setup with an external association config repository (clones via git and symlinks configs):
#   curl -fsSL https://raw.githubusercontent.com/Datateknologerna-vid-Abo-Akademi/date-platform/main/scripts/setup-dev.sh | bash -s -- \
#     --associations-repo git@github.com:org/my-associations.git \
#     --associations-subpath associations
#
# Safe to run multiple times: never overwrites existing git checkouts, .dev.vars,
# or manually populated .local/associations/ directories.

set -euo pipefail

APP_REPO_SLUG="Datateknologerna-vid-Abo-Akademi/date-platform"
APP_SSH_URL="git@github.com:${APP_REPO_SLUG}.git"
APP_HTTPS_URL="https://github.com/${APP_REPO_SLUG}.git"
NVM_VERSION="v0.40.3"
NODE_TARGET_MAJOR="24"
NODE_MIN_MAJOR="22"
PNPM_MIN_MAJOR="10"
LOCK_FILE="${TMPDIR:-/tmp}/date-platform-setup-dev.lock"

WORKSPACE_DIR="${PWD}"
WORKSPACE_DIR_EXPLICIT=0
ASSOC_REPO_URL=""
ASSOC_REPO_DIR_NAME=""
ASSOC_SUBPATH="associations"
ASSOC_LOCAL_DIR=""
ASSOC_ID=""
DO_SEED=1
SKIP_INSTALL=0
ALLOW_WINDOWS_FS=0
NVM_INSTALLED_THIS_RUN=0

usage() {
  cat <<'EOF'
Usage: setup-dev.sh [options]

Bootstraps a local DaTe Platform development environment on WSL Ubuntu, Linux, or macOS.
Safe to re-run: existing repositories, .dev.vars, and local changes are preserved.

Options:
  --associations-repo <url>       Git URL of an external repository containing association
                                  configs (<id>/config.json + <id>/assets/) to clone and link
  --associations-subpath <path>   Subdirectory inside --associations-repo holding <id>/ folders
                                  (default: associations; use "." for repo root)
  --associations-repo-dir <name>  Folder name to clone --associations-repo into inside --dir
                                  (default: derived from repository name)
  --associations-dir <path>       Existing local directory of <id>/ association folders to link
  --assoc <id>                    Link and auto-activate a single association from the external
                                  associations directory
  --dir <path>                    Parent workspace directory (default: current directory)
  --no-seed                       Skip seeding local demo data (pnpm dev:seed)
  --skip-install                  Skip installing system packages, Node, and pnpm
  --allow-windows-fs              Allow workspace under /mnt/<drive> on WSL (not recommended)
  -h, --help                      Show this help message
EOF
}

log_info() {
  printf '[setup] %s\n' "$1"
}

log_ok() {
  printf '[ok]    %s\n' "$1"
}

log_warn() {
  printf '[warn]  %s\n' "$1" >&2
}

log_err() {
  printf '[error] %s\n' "$1" >&2
}

die() {
  log_err "$1"
  exit 1
}

is_ssh_git_url() {
  [[ "$1" == git@* || "$1" == ssh://* ]]
}

derive_repo_dir_name() {
  local raw="$1"
  raw="${raw%/}"
  raw="${raw%.git}"
  raw="${raw##*/}"
  raw="${raw##*:}"
  echo "$raw"
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --associations-repo)
      [[ $# -ge 2 ]] || die "--associations-repo requires a git repository URL"
      ASSOC_REPO_URL="$2"
      shift 2
      ;;
    --associations-repo=*)
      ASSOC_REPO_URL="${1#--associations-repo=}"
      shift
      ;;
    --associations-subpath)
      [[ $# -ge 2 ]] || die "--associations-subpath requires a relative path"
      ASSOC_SUBPATH="$2"
      shift 2
      ;;
    --associations-subpath=*)
      ASSOC_SUBPATH="${1#--associations-subpath=}"
      shift
      ;;
    --associations-repo-dir)
      [[ $# -ge 2 ]] || die "--associations-repo-dir requires a directory name"
      ASSOC_REPO_DIR_NAME="$2"
      shift 2
      ;;
    --associations-repo-dir=*)
      ASSOC_REPO_DIR_NAME="${1#--associations-repo-dir=}"
      shift
      ;;
    --associations-dir)
      [[ $# -ge 2 ]] || die "--associations-dir requires a local directory path"
      ASSOC_LOCAL_DIR="$2"
      shift 2
      ;;
    --associations-dir=*)
      ASSOC_LOCAL_DIR="${1#--associations-dir=}"
      shift
      ;;
    --assoc)
      [[ $# -ge 2 ]] || die "--assoc requires an association id"
      ASSOC_ID="$2"
      shift 2
      ;;
    --assoc=*)
      ASSOC_ID="${1#--assoc=}"
      shift
      ;;
    --dir)
      [[ $# -ge 2 ]] || die "--dir requires a directory path"
      WORKSPACE_DIR="$2"
      WORKSPACE_DIR_EXPLICIT=1
      shift 2
      ;;
    --dir=*)
      WORKSPACE_DIR="${1#--dir=}"
      WORKSPACE_DIR_EXPLICIT=1
      shift
      ;;
    --no-seed)
      DO_SEED=0
      shift
      ;;
    --skip-install)
      SKIP_INSTALL=1
      shift
      ;;
    --allow-windows-fs)
      ALLOW_WINDOWS_FS=1
      shift
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      die "Unknown option: $1 (run with --help for usage)"
      ;;
  esac
done

if [[ -n "$ASSOC_ID" && ! "$ASSOC_ID" =~ ^[a-z0-9][a-z0-9-]{0,31}$ ]]; then
  die "Invalid --assoc value '$ASSOC_ID'. Expected a lowercase alphanumeric slug."
fi

if [[ -n "$ASSOC_ID" && -z "$ASSOC_REPO_URL" && -z "$ASSOC_LOCAL_DIR" ]]; then
  die "--assoc requires either --associations-repo <url> or --associations-dir <path>."
fi

if [[ -n "$ASSOC_REPO_URL" && -n "$ASSOC_LOCAL_DIR" ]]; then
  die "Pass either --associations-repo or --associations-dir, not both."
fi

if [[ -n "$ASSOC_SUBPATH" && ( "$ASSOC_SUBPATH" == /* || "$ASSOC_SUBPATH" == *..* ) ]]; then
  die "Invalid --associations-subpath '$ASSOC_SUBPATH'. Expected a safe relative path inside the repository."
fi

if [[ -n "$ASSOC_REPO_DIR_NAME" && ! "$ASSOC_REPO_DIR_NAME" =~ ^[A-Za-z0-9._-]+$ ]]; then
  die "Invalid --associations-repo-dir '$ASSOC_REPO_DIR_NAME'."
fi

# Prevent accidental concurrent runs in two terminals.
if command -v flock >/dev/null 2>&1; then
  exec 9>"$LOCK_FILE"
  if ! flock -n 9; then
    die "Another setup-dev.sh run is already in progress ($LOCK_FILE)."
  fi
fi

# Resolve workspace path cleanly (supports ~ prefix and relative paths).
WORKSPACE_DIR="${WORKSPACE_DIR/#\~/$HOME}"
mkdir -p "$WORKSPACE_DIR"
WORKSPACE_DIR="$(cd "$WORKSPACE_DIR" && pwd)"

# If invoked from inside an existing date-platform checkout without an explicit --dir,
# use its parent directory instead of cloning a nested date-platform/date-platform/.
if [[ "$WORKSPACE_DIR_EXPLICIT" -eq 0 && -d "${WORKSPACE_DIR}/.git" && -f "${WORKSPACE_DIR}/package.json" ]]; then
  if grep -q '"name"[[:space:]]*:[[:space:]]*"date-platform"' "${WORKSPACE_DIR}/package.json" 2>/dev/null; then
    WORKSPACE_DIR="$(dirname "$WORKSPACE_DIR")"
    log_info "Detected existing date-platform checkout in current directory; using ${WORKSPACE_DIR} as workspace root."
  fi
fi

# Guard against running on the Windows filesystem inside WSL (/mnt/c/...), which
# breaks Vite file-watching HMR and makes pnpm/D1 dramatically slower.
if grep -qiE 'microsoft|wsl' /proc/version 2>/dev/null; then
  if [[ "$WORKSPACE_DIR" =~ ^/mnt/[a-zA-Z](/|$) ]]; then
    if [[ "$ALLOW_WINDOWS_FS" -ne 1 ]]; then
      cat >&2 <<EOF
[error] Workspace path '$WORKSPACE_DIR' is on the Windows filesystem inside WSL.
        Node/pnpm installs are much slower there and Vite HMR file watching can break.

Move into a native Linux directory first (for example: cd ~ or mkdir -p ~/dev && cd ~/dev),
or pass --dir <linux-path> (or --allow-windows-fs to override).
EOF
      exit 1
    fi
    log_warn "Using Windows filesystem path '$WORKSPACE_DIR' inside WSL; HMR and installs may be slow."
  fi
fi

NEEDS_SSH=0
if [[ -n "$ASSOC_REPO_URL" ]] && is_ssh_git_url "$ASSOC_REPO_URL"; then
  NEEDS_SSH=1
fi

ensure_base_packages() {
  local missing=()
  command -v git >/dev/null 2>&1 || missing+=(git)
  command -v curl >/dev/null 2>&1 || missing+=(curl)
  if [[ "$NEEDS_SSH" -eq 1 ]] && ! command -v ssh >/dev/null 2>&1; then
    missing+=(openssh-client)
  fi

  if [[ ${#missing[@]} -eq 0 ]]; then
    return 0
  fi

  if [[ "$SKIP_INSTALL" -eq 1 ]]; then
    die "Missing required tools: ${missing[*]}. Install them and re-run."
  fi

  if command -v apt-get >/dev/null 2>&1; then
    log_info "Installing missing base packages via apt: ${missing[*]}"
    local sudo_cmd=""
    if [[ "$(id -u)" -ne 0 ]]; then
      command -v sudo >/dev/null 2>&1 || die "sudo is required to install ${missing[*]} via apt-get."
      sudo_cmd="sudo"
    fi
    $sudo_cmd apt-get update -qq
    $sudo_cmd apt-get install -y -qq ca-certificates "${missing[@]}"
  else
    die "Missing required tools: ${missing[*]}. Install them with your package manager and re-run."
  fi
}

SSH_OPTS=(-o BatchMode=yes -o StrictHostKeyChecking=accept-new -o ConnectTimeout=10)
GIT_SSH_CMD="ssh -o BatchMode=yes -o StrictHostKeyChecking=accept-new -o ConnectTimeout=10"

check_associations_repo_access() {
  log_info "Checking git access to ${ASSOC_REPO_URL}..."

  if is_ssh_git_url "$ASSOC_REPO_URL" && [[ "$ASSOC_REPO_URL" == *github.com* ]]; then
    local ssh_output=""
    ssh_output="$(ssh "${SSH_OPTS[@]}" -T git@github.com 2>&1 || true)"
    if [[ "$ssh_output" != *"successfully authenticated"* ]]; then
      cat >&2 <<EOF
[error] GitHub SSH authentication is not configured or not loaded in ssh-agent.

Set up SSH for GitHub in WSL/Ubuntu first, then re-run this script:
  1. Generate a key:   ssh-keygen -t ed25519 -C "your-email@example.com"
  2. Start ssh-agent:  eval "\$(ssh-agent -s)" && ssh-add ~/.ssh/id_ed25519
  3. Print public key: cat ~/.ssh/id_ed25519.pub
  4. Add it on GitHub: https://github.com/settings/keys
  5. Test connection:  ssh -T git@github.com

SSH output:
  ${ssh_output}
EOF
      exit 1
    fi
  fi

  if ! GIT_SSH_COMMAND="$GIT_SSH_CMD" GIT_TERMINAL_PROMPT=0 git ls-remote --exit-code "$ASSOC_REPO_URL" HEAD >/dev/null 2>&1; then
    cat >&2 <<EOF
[error] Could not access association repository:
  ${ASSOC_REPO_URL}

Check that your SSH key or git credentials are configured and that your account
has read access to that repository.

To develop without an external association repository (using the built-in default
demo config), re-run without --associations-repo.
EOF
    exit 1
  fi

  log_ok "Verified access to ${ASSOC_REPO_URL}."
}

load_nvm_if_present() {
  export NVM_DIR="${NVM_DIR:-$HOME/.nvm}"
  if [[ -s "$NVM_DIR/nvm.sh" ]]; then
    # nvm.sh is not always `set -u` clean on older versions.
    set +u
    # shellcheck source=/dev/null
    . "$NVM_DIR/nvm.sh"
    set -u
  fi
}

node_major_version() {
  if ! command -v node >/dev/null 2>&1; then
    echo "0"
    return
  fi
  node -p 'Number(process.versions.node.split(".")[0])' 2>/dev/null || echo "0"
}

pnpm_major_version() {
  if ! command -v pnpm >/dev/null 2>&1; then
    echo "0"
    return
  fi
  pnpm --version 2>/dev/null | awk -F. '{print $1+0}' || echo "0"
}

ensure_node_and_pnpm() {
  load_nvm_if_present

  local current_node_major
  current_node_major="$(node_major_version)"
  if [[ "$current_node_major" -lt "$NODE_MIN_MAJOR" ]]; then
    if [[ "$SKIP_INSTALL" -eq 1 ]]; then
      die "Node.js >= ${NODE_MIN_MAJOR} is required (found major version ${current_node_major})."
    fi
    export NVM_DIR="${NVM_DIR:-$HOME/.nvm}"
    if [[ ! -s "$NVM_DIR/nvm.sh" ]]; then
      log_info "Installing nvm ${NVM_VERSION} into ${NVM_DIR}..."
      curl -fsSL "https://raw.githubusercontent.com/nvm-sh/nvm/${NVM_VERSION}/install.sh" | bash
      NVM_INSTALLED_THIS_RUN=1
    fi
    load_nvm_if_present
    log_info "Installing Node.js ${NODE_TARGET_MAJOR} via nvm..."
    set +u
    nvm install "$NODE_TARGET_MAJOR"
    nvm alias default "$NODE_TARGET_MAJOR"
    nvm use "$NODE_TARGET_MAJOR"
    set -u
  fi
  log_ok "Node.js $(node -v) ready."

  local current_pnpm_major
  current_pnpm_major="$(pnpm_major_version)"
  if [[ "$current_pnpm_major" -lt "$PNPM_MIN_MAJOR" ]]; then
    if [[ "$SKIP_INSTALL" -eq 1 ]]; then
      die "pnpm >= ${PNPM_MIN_MAJOR} is required (found major version ${current_pnpm_major})."
    fi
    log_info "Installing pnpm 10..."
    if command -v corepack >/dev/null 2>&1; then
      corepack enable 2>/dev/null || true
      corepack prepare pnpm@10 --activate 2>/dev/null || npm install -g pnpm@10
    else
      npm install -g pnpm@10
    fi
  fi
  log_ok "pnpm $(pnpm --version) ready."
}

clone_repo_if_missing() {
  local name="$1"
  local url="$2"
  local dest="$3"
  local use_ssh="$4"

  if [[ -d "$dest/.git" ]]; then
    log_ok "$name already cloned at $dest (leaving existing checkout untouched)."
    return 0
  fi

  if [[ -e "$dest" ]]; then
    die "Path '$dest' already exists and is not a git repository. Move it or pass a different --dir."
  fi

  log_info "Cloning $name into $dest..."
  if [[ "$use_ssh" -eq 1 ]]; then
    GIT_SSH_COMMAND="$GIT_SSH_CMD" git clone "$url" "$dest"
  else
    git clone "$url" "$dest"
  fi
  log_ok "Cloned $name into $dest."
}

link_external_associations() {
  local app_dir="$1"
  local source_root="$2"
  local local_dir="${app_dir}/.local"
  local local_assoc_path="${local_dir}/associations"

  source_root="$(readlink -f "$source_root" 2>/dev/null || echo "$source_root")"
  if [[ ! -d "$source_root" ]]; then
    die "Expected association configs at '$source_root', but the directory was not found."
  fi

  mkdir -p "$local_dir"

  if [[ -n "$ASSOC_ID" ]]; then
    local single_src="${source_root}/${ASSOC_ID}"
    if [[ ! -f "${single_src}/config.json" ]]; then
      local available=()
      local cfg_path=""
      for cfg_path in "${source_root}"/*/config.json; do
        [[ -f "$cfg_path" ]] || continue
        available+=("$(basename "$(dirname "$cfg_path")")")
      done
      die "Association '${ASSOC_ID}' not found under ${source_root}. Available: ${available[*]:-(none)}"
    fi

    if [[ -L "$local_assoc_path" ]]; then
      rm "$local_assoc_path"
    fi
    mkdir -p "$local_assoc_path"

    local target_link="${local_assoc_path}/${ASSOC_ID}"
    if [[ -L "$target_link" ]]; then
      local current_resolved=""
      current_resolved="$(readlink -f "$target_link" 2>/dev/null || true)"
      if [[ "$current_resolved" == "$single_src" ]]; then
        log_ok "Association '${ASSOC_ID}' already linked at ${target_link}."
        return 0
      fi
      rm "$target_link"
    elif [[ -e "$target_link" ]]; then
      log_warn "${target_link} already exists as a local directory (leaving untouched)."
      return 0
    fi

    ln -s "$single_src" "$target_link"
    log_ok "Linked single association '${ASSOC_ID}' at ${target_link} -> ${single_src}."
    return 0
  fi

  if [[ -L "$local_assoc_path" ]]; then
    local current_resolved=""
    current_resolved="$(readlink -f "$local_assoc_path" 2>/dev/null || true)"
    if [[ "$current_resolved" == "$source_root" ]]; then
      log_ok "Associations already symlinked at ${local_assoc_path}."
      return 0
    fi
    rm "$local_assoc_path"
  elif [[ -e "$local_assoc_path" ]]; then
    log_warn "${local_assoc_path} already exists as a local directory (leaving untouched; remove it and re-run if you want the external associations symlinked)."
    return 0
  fi

  ln -s "$source_root" "$local_assoc_path"
  log_ok "Symlinked external associations at ${local_assoc_path} -> ${source_root}."
}

# --- Execute setup pipeline ---

ensure_base_packages

# Fail early on missing git/SSH access before installing Node or cloning anything.
if [[ -n "$ASSOC_REPO_URL" ]]; then
  check_associations_repo_access
fi

if [[ -n "$ASSOC_LOCAL_DIR" ]]; then
  ASSOC_LOCAL_DIR="${ASSOC_LOCAL_DIR/#\~/$HOME}"
  [[ -d "$ASSOC_LOCAL_DIR" ]] || die "Local associations directory not found: ${ASSOC_LOCAL_DIR}"
fi

ensure_node_and_pnpm

APP_DIR="${WORKSPACE_DIR}/date-platform"

# Prefer SSH for date-platform when already authenticated to GitHub, otherwise HTTPS.
if command -v ssh >/dev/null 2>&1 && ssh "${SSH_OPTS[@]}" -T git@github.com 2>&1 | grep -q "successfully authenticated"; then
  clone_repo_if_missing "date-platform" "$APP_SSH_URL" "$APP_DIR" 1
else
  clone_repo_if_missing "date-platform" "$APP_HTTPS_URL" "$APP_DIR" 0
fi

RESOLVED_ASSOC_ROOT=""
if [[ -n "$ASSOC_REPO_URL" ]]; then
  repo_name="${ASSOC_REPO_DIR_NAME:-$(derive_repo_dir_name "$ASSOC_REPO_URL")}"
  [[ -n "$repo_name" ]] || die "Could not derive directory name from --associations-repo '${ASSOC_REPO_URL}'. Pass --associations-repo-dir."
  ASSOC_REPO_DEST="${WORKSPACE_DIR}/${repo_name}"
  clone_repo_if_missing "$repo_name" "$ASSOC_REPO_URL" "$ASSOC_REPO_DEST" "$NEEDS_SSH"
  if [[ "$ASSOC_SUBPATH" == "." || -z "$ASSOC_SUBPATH" ]]; then
    RESOLVED_ASSOC_ROOT="$ASSOC_REPO_DEST"
  else
    RESOLVED_ASSOC_ROOT="${ASSOC_REPO_DEST}/${ASSOC_SUBPATH}"
  fi
  link_external_associations "$APP_DIR" "$RESOLVED_ASSOC_ROOT"
elif [[ -n "$ASSOC_LOCAL_DIR" ]]; then
  RESOLVED_ASSOC_ROOT="$ASSOC_LOCAL_DIR"
  link_external_associations "$APP_DIR" "$RESOLVED_ASSOC_ROOT"
fi

log_info "Installing dependencies and bootstrapping local D1 in ${APP_DIR}..."
(
  cd "$APP_DIR"
  pnpm install
  if [[ "$DO_SEED" -eq 1 ]]; then
    pnpm dev:setup --seed
  else
    pnpm dev:setup
  fi
)

printf '\n=== DaTe Platform local dev is ready ===\n'
printf '  App directory: %s\n' "$APP_DIR"
if [[ -n "$RESOLVED_ASSOC_ROOT" ]]; then
  if [[ -n "$ASSOC_ID" ]]; then
    printf '  Association:   %s (linked from %s; auto-active on pnpm dev)\n' "$ASSOC_ID" "$RESOLVED_ASSOC_ROOT"
  else
    printf '  Associations:  Linked from %s (switch via bottom-right dev pill or /?assoc=<id>)\n' "$RESOLVED_ASSOC_ROOT"
  fi
else
  printf '  Association:   Built-in default demo config\n'
fi
if [[ "$DO_SEED" -eq 1 ]]; then
  printf '  Admin login:   admin / admin123456 (http://localhost:5173/admin)\n'
  printf '  Member login:  member / member123456 (http://localhost:5173/login)\n'
fi
printf '\nNext step:\n'
if [[ "$NVM_INSTALLED_THIS_RUN" -eq 1 ]]; then
  printf '  source ~/.bashrc  # load nvm/node in this terminal (or open a new WSL tab)\n'
fi
printf '  cd %s\n' "$APP_DIR"
printf '  pnpm dev\n'
