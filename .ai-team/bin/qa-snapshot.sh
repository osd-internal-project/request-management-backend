#!/usr/bin/env bash
# Snapshot แบบอ่านอย่างเดียวของ commit ที่ QA ต้องทดสอบ
#
#   .ai-team/bin/qa-snapshot.sh <commit-sha>           สร้าง snapshot แล้วพิมพ์ path
#   .ai-team/bin/qa-snapshot.sh --verify <commit-sha>  ยืนยันว่าโค้ดใน snapshot ยังตรงกับ commit
#   .ai-team/bin/qa-snapshot.sh --remove <commit-sha>  ลบ snapshot ของ commit นั้น (ใช้หลัง QA ผ่าน)
#   .ai-team/bin/qa-snapshot.sh --prune <days>         ลบ snapshot ที่เก่ากว่าจำนวนวันที่ระบุ
#   .ai-team/bin/qa-snapshot.sh --clean                ลบ snapshot ทั้งหมด
#
# Snapshot เป็นสำเนาจาก git archive: ไม่มี .git จึง commit กลับไม่ได้ และไฟล์โค้ดถูกตั้งเป็นอ่านอย่างเดียว
# ไฟล์ใหม่ที่การทดสอบสร้างเอง (เช่น cache) ยังสร้างได้
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
QA_DIR="$ROOT/.ai-team/qa"

die() { echo "error: $*" >&2; exit 1; }

resolve() {
  local ref="$1"
  [[ "$ref" =~ ^[0-9a-fA-F]{7,40}$ ]] || die "ต้องระบุ commit SHA (7-40 ตัว) ไม่ใช่ชื่อ branch"
  git -C "$ROOT" rev-parse --verify --quiet "$ref^{commit}" || die "ไม่พบ commit $ref"
}

remove_tree() {
  [ -d "$1" ] || return 0
  chmod -R u+w "$1"
  rm -rf "$1"
}

case "${1:-}" in
  --clean)
    remove_tree "$QA_DIR"
    echo "ลบ snapshot ทั้งหมดแล้ว"
    ;;

  --verify)
    sha="$(resolve "${2:-}")"
    dest="$QA_DIR/${sha:0:12}"
    [ -d "$dest" ] || die "ยังไม่มี snapshot ของ $sha"
    bad=0
    while IFS=$'\t' read -r meta path; do
      set -- $meta
      mode="$1"; type="$2"; blob="$3"
      [ "$type" = "blob" ] || continue
      [ "$mode" = "120000" ] && continue
      if [ ! -f "$dest/$path" ]; then echo "MISSING $path"; bad=1; continue; fi
      if [ "$(git -C "$ROOT" hash-object "$dest/$path")" != "$blob" ]; then echo "MODIFIED $path"; bad=1; fi
    done < <(git -C "$ROOT" -c core.quotepath=off ls-tree -r "$sha")
    if [ "$bad" -ne 0 ]; then echo "VERIFY=FAIL โค้ดใน snapshot ไม่ตรงกับ commit $sha"; exit 1; fi
    echo "VERIFY=OK โค้ดใน snapshot ตรงกับ commit $sha"
    ;;

  --remove)
    sha="$(resolve "${2:-}")"
    dest="$QA_DIR/${sha:0:12}"
    if [ -d "$dest" ]; then
      remove_tree "$dest"
      echo "ลบ snapshot ของ $sha แล้ว"
    else
      echo "ไม่มี snapshot ของ $sha ให้ลบ"
    fi
    ;;

  --prune)
    days="${2:-}"
    [[ "$days" =~ ^[0-9]+$ ]] || die "ต้องระบุจำนวนวันเป็นตัวเลข"
    removed=0
    if [ -d "$QA_DIR" ]; then
      while IFS= read -r old; do
        remove_tree "$old"
        removed=$((removed + 1))
      done < <(find "$QA_DIR" -mindepth 1 -maxdepth 1 -type d -mtime +"$days")
    fi
    echo "ลบ snapshot ที่เก่ากว่า $days วัน: $removed รายการ"
    ;;

  ""|-*)
    die "usage: qa-snapshot.sh <commit-sha> | --verify <sha> | --remove <sha> | --prune <days> | --clean"
    ;;

  *)
    git -C "$ROOT" fetch --quiet origin 2>/dev/null || true
    sha="$(resolve "$1")"
    dest="$QA_DIR/${sha:0:12}"
    remove_tree "$dest"
    mkdir -p "$dest"
    git -C "$ROOT" archive "$sha" | tar -x -C "$dest"
    find "$dest" -type f -exec chmod a-w {} +
    echo "COMMIT=$sha"
    echo "SNAPSHOT=.ai-team/qa/${sha:0:12}"
    ;;
esac
