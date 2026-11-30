sync_ops_assets() {
  set +e
  local src=C:/Users/15657.DC-PC/WorkBuddy/2026-09-18-01-42-17/wud-sync/.opstest/opt
  local dst=C:/Users/15657.DC-PC/WorkBuddy/2026-09-18-01-42-17/wud-sync/.opstest/store

  [ -d "$src" ] || return 0
  [ -f "$src/wud-success-update.js" ] || return 0
  mkdir -p "$dst" 2>/dev/null || return 0

  # 用户手工热修优先：存在该标记时完全跳过覆盖
  if [ -f "$dst/.ops-local-override" ]; then
    echo "[ops-sync] skip: $dst/.ops-local-override present" >&2
    return 0
  fi

  local want=unknown
  [ -f "$src/VERSION" ] && want="$(tr -d '[:space:]' < "$src/VERSION")"
  local have=
  [ -f "$dst/.ops-version" ] && have="$(tr -d '[:space:]' < "$dst/.ops-version")"

  if [ "$want" = "$have" ] && [ -f "$dst/wud-success-update.js" ]; then
    echo "[ops-sync] up to date ($want)" >&2
    return 0
  fi

  # 覆盖前把现网脚本按版本 + 时间戳备份，保留手工回退能力
  if [ -f "$dst/wud-success-update.js" ]; then
    local backup="$dst/backups/pre-ops-${want}-$(date +%Y%m%d-%H%M%S)"
    mkdir -p "$backup" 2>/dev/null &&
      cp -a "$dst/wud-success-update.js" "$backup/" 2>/dev/null &&
      echo "[ops-sync] backup -> $backup" >&2
  fi

  if ! cp -f "$src/wud-success-update.js" "$dst/wud-success-update.js" 2>/dev/null; then
    echo "[ops-sync] copy failed, keeping existing script" >&2
    return 0
  fi

  printf '%s\n' "$want" > "$dst/.ops-version" 2>/dev/null
  echo "[ops-sync] synced ops $want -> $dst/wud-success-update.js" >&2
  return 0
}
