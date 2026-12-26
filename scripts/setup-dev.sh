#!/usr/bin/env bash
# One-command idempotent local dev setup for DaTe Platform (WSL Ubuntu / Linux / macOS).
#
# Public dev (no infra access required):
#   curl -fsSL https://raw.githubusercontent.com/Datateknologerna-vid-Abo-Akademi/date-platform/main/scripts/setup-dev.sh | bash
#
# Full dev with access to private Datateknologerna-vid-Abo-Akademi/infra:
#   curl -fsSL https://raw.githubusercontent.com/Datateknologerna-vid-Abo-Akademi/date-platform/main/scripts/setup-dev.sh | bash -s -- --infra
#
# Safe to run multiple times: never overwrites existing git checkouts, .dev.vars,
# or manually populated .local/associations/ directories.

set -euo pipefail

APP_REPO_SLUG="Datateknologerna-vid-Abo-Akademi/date-platform"
INFRA_REPO_SLUG="Datateknologerna-vid-Abo-Akademi/infra"
APP_SSH_URL="git@github.com:${APP_REPO_SLUG}.git"
APP_HTTPS_URL="https://github.com/${APP_REPO_SLUG}.git"
INFRA_SSH_URL="git@github.com:${INFRA_REPO_SLUG}.git"
NVM_VERSION="v0.40.3"
NODE_TARGET_MAJOR="24"
NODE_MIN_MAJOR="22"
PNPM_MIN_MAJOR="10"
LOCK_FILE="${TMPDIR:-/tmp}/date-platform-setup-dev.lock"

WORKSPACE_DIR="${HOME}/code"
WITH_INFRA=0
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
  --infra              Verify GitHub SSH access, clone the private infra repo, and
                       symlink all association configs into .local/associations
  --assoc <id>         Link and auto-activate a single association (e.g. date, kk);
                       implies --infra
  --dir <path>         Parent workspace directory (default: ~/code)
  --no-seed            Skip seeding local demo data (pnpm dev:seed)
  --skip-install       Skip installing system packages, Node, and pnpm
  --allow-windows-fs   Allow workspace under /mnt/<drive> on WSL (not recommended)
  -h, --help           Show this help message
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

while [[ $# -gt 0 ]]; do
  case "$1" in
    --infra)
      WITH_INFRA=1
      shift
      ;;
    --assoc)
      [[ $# -ge 2 ]] || die "--assoc requires an association id (for example: --assoc date)"
      ASSOC_ID="$2"
      WITH_INFRA=1
      shift 2
      ;;
    --assoc=*)
      ASSOC_ID="${1#--assoc=}"
      WITH_INFRA=1
      shift
      ;;
    --dir)
      [[ $# -ge 2 ]] || die "--dir requires a directory path"
      WORKSPACE_DIR="$2"
      shift 2
      ;;
    --dir=*)
      WORKSPACE_DIR="${1#--dir=}"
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
  die "Invalid --assoc value '$ASSOC_ID'. Expected a lowercase alphanumeric slug (e.g. date, kk, pulterit)."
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

# Guard against running on the Windows filesystem inside WSL (/mnt/c/...), which
# breaks Vite file-watching HMR and makes pnpm/D1 dramatically slower.
if grep -qiE 'microsoft|wsl' /proc/version 2>/dev/null; then
  if [[ "$WORKSPACE_DIR" =~ ^/mnt/[a-zA-Z](/|$) ]]; then
    if [[ "$ALLOW_WINDOWS_FS" -ne 1 ]]; then
      cat >&2 <<EOF
[error] Workspace path '$WORKSPACE_DIR' is on the Windows filesystem inside WSL.
        Node/pnpm installs are much slower there and Vite HMR file watching can break.

Re-run with a native Linux path (recommended):
  --dir "\$HOME/code"

Or pass --allow-windows-fs if you intentionally want to use $WORKSPACE_DIR.
EOF
      exit 1
    fi
    log_warn "Using Windows filesystem path '$WORKSPACE_DIR' inside WSL; HMR and installs may be slow."
  fi
fi

ensure_base_packages() {
  local missing=()
  command -v git >/dev/null 2>&1 || missing+=(git)
  command -v curl >/dev/null 2>&1 || missing+=(curl)
  if [[ "$WITH_INFRA" -eq 1 ]] && ! command -v ssh >/dev/null 2>&1; then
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

check_github_ssh_and_infra_access() {
  log_info "Checking GitHub SSH authentication and access to ${INFRA_REPO_SLUG}..."

  local ssh_output=""
  ssh_output="$(ssh "${SSH_OPTS[@]}" -T git@github.com 2>&1 || true)"
  if [[ "$ssh_output" != *"successfully authenticated"* ]]; then
    cat >&2 <<EOF
[error] GitHub SSH authentication is not configured or not loaded in ssh-agent.

Set up SSH for GitHub in WSL/Ubuntu first, then re-run this script:
  1. Generate a key:  ssh-keygen -t ed25519 -C "your-email@example.com"
  2. Start ssh-agent: eval "\$(ssh-agent -s)" && ssh-add ~/.ssh/id_ed25519
  3. Print public key: cat ~/.ssh/id_ed25519.pub
  4. Add it on GitHub: https://github.com/settings/keys
  5. Test connection:  ssh -T git@github.com

SSH output:
  ${ssh_output}
EOF
    exit 1
  fi

  if ! GIT_SSH_COMMAND="$GIT_SSH_CMD" git ls-remote --exit-code "$INFRA_SSH_URL" HEAD >/dev/null 2>&1; then
    cat >&2 <<EOF
[error] GitHub SSH authenticated, but your account cannot access ${INFRA_REPO_SLUG}.

If you are a maintainer or board developer, ask an admin to grant access to:
  https://github.com/${INFRA_REPO_SLUG}

If you do not need private association configs, re-run without --infra to develop
against the built-in default demo association.
EOF
    exit 1
  fi

  log_ok "GitHub SSH and access to ${INFRA_REPO_SLUG} verified."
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
    local existing_remote=""
    existing_remote="$(git -C "$dest" remote get-url origin 2>/dev/null || true)"
    if [[ -n "$existing_remote" && "$existing_remote" != *"$name"* ]]; then
      log_warn "$dest already exists with unexpected origin '$existing_remote' (leaving untouched)."
    else
      log_ok "$name already cloned at $dest (leaving existing checkout untouched)."
    fi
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

link_infra_associations() {
  local app_dir="$1"
  local infra_dir="$2"
  local infra_assoc_root="${infra_dir}/workers/date-platform/associations"
  local local_dir="${app_dir}/.local"
  local local_assoc_path="${local_dir}/associations"

  if [[ ! -d "$infra_assoc_root" ]]; then
    die "Expected association configs at '$infra_assoc_root', but the directory was not found."
  fi

  mkdir -p "$local_dir"

  if [[ -n "$ASSOC_ID" ]]; then
    local single_src="${infra_assoc_root}/${ASSOC_ID}"
    if [[ ! -f "${single_src}/config.json" ]]; then
      local available=()
      local cfg_path=""
      for cfg_path in "${infra_assoc_root}"/*/config.json; do
        [[ -f "$cfg_path" ]] || continue
        available+=("$(basename "$(dirname "$cfg_path")")")
      done
      die "Association '${ASSOC_ID}' not found under ${infra_assoc_root}. Available: ${available[*]:-(none)}"
    fi

    if [[ -L "$local_assoc_path" ]]; then
      # Replace whole-directory symlink with a single-association folder link.
      rm "$local_assoc_path"
    fi
    mkdir -p "$local_assoc_path"

    local target_link="${local_assoc_path}/${ASSOC_ID}"
    local rel_target="../../../infra/workers/date-platform/associations/${ASSOC_ID}"
    if [[ -L "$target_link" ]]; then
      local current_resolved=""
      local desired_resolved=""
      current_resolved="$(cd "$local_assoc_path" && readlink -f "$target_link" 2>/dev/null || true)"
      desired_resolved="$(readlink -f "$single_src" 2>/dev/null || echo "$single_src")"
      if [[ "$current_resolved" == "$desired_resolved" ]]; then
        log_ok "Association '${ASSOC_ID}' already linked at ${target_link}."
        return 0
      fi
      rm "$target_link"
    elif [[ -e "$target_link" ]]; then
      log_warn "${target_link} already exists as a local directory (leaving untouched)."
      return 0
    fi

    ln -s "$rel_target" "$target_link"
    log_ok "Linked single association '${ASSOC_ID}' at ${target_link}."
    return 0
  fi

  # Default --infra mode: symlink all associations into .local/associations.
  local rel_all="../../infra/workers/date-platform/associations"
  if [[ -L "$local_assoc_path" ]]; then
    local current_resolved=""
    local desired_resolved=""
    current_resolved="$(readlink -f "$local_assoc_path" 2>/dev/null || true)"
    desired_resolved="$(readlink -f "$infra_assoc_root" 2>/dev/null || echo "$infra_assoc_root")"
    if [[ "$current_resolved" == "$desired_resolved" ]]; then
      log_ok "Associations already symlinked at ${local_assoc_path}."
      return 0
    fi
    rm "$local_assoc_path"
  elif [[ -e "$local_assoc_path" ]]; then
    log_warn "${local_assoc_path} already exists as a local directory (leaving untouched; remove it and re-run if you want all infra associations symlinked)."
    return 0
  fi

  ln -s "$rel_all" "$local_assoc_path"
  log_ok "Symlinked all infra associations at ${local_assoc_path} -> ${rel_all}."
}

# --- Execute setup pipeline ---

ensure_base_packages

# Fail early on missing SSH or infra access before installing Node or cloning anything.
if [[ "$WITH_INFRA" -eq 1 ]]; then
  check_github_ssh_and_infra_access
fi

ensure_node_and_pnpm

APP_DIR="${WORKSPACE_DIR}/date-platform"
INFRA_DIR="${WORKSPACE_DIR}/infra"

if [[ "$WITH_INFRA" -eq 1 ]]; then
  clone_repo_if_missing "date-platform" "$APP_SSH_URL" "$APP_DIR" 1
  clone_repo_if_missing "infra" "$INFRA_SSH_URL" "$INFRA_DIR" 1
  link_infra_associations "$APP_DIR" "$INFRA_DIR"
else
  # Prefer SSH when already authenticated to GitHub, otherwise fall back to HTTPS.
  if command -v ssh >/dev/null 2>&1 && ssh "${SSH_OPTS[@]}" -T git@github.com 2>&1 | grep -q "successfully authenticated"; then
    clone_repo_if_missing "date-platform" "$APP_SSH_URL" "$APP_DIR" 1
  else
    clone_repo_if_missing "date-platform" "$APP_HTTPS_URL" "$APP_DIR" 0
  fi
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
if [[ "$WITH_INFRA" -eq 1 ]]; then
  printf '  Infra dir:     %s\n' "$INFRA_DIR"
  if [[ -n "$ASSOC_ID" ]]; then
    printf '  Association:   %s (auto-active on pnpm dev; switch via bottom-right dev pill)\n' "$ASSOC_ID"
  else
    printf '  Associations:  All linked in .local/associations (switch via bottom-right dev pill or /?assoc=<id>)\n'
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
