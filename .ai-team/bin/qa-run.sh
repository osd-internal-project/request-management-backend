#!/usr/bin/env bash
# รันคำสั่งทดสอบที่ project ประกาศไว้ ภายใน snapshot ของ commit ที่ต้องทดสอบ
#
#   .ai-team/bin/qa-run.sh --list                         แสดงชื่อคำสั่งที่ใช้ได้
#   .ai-team/bin/qa-run.sh <commit-sha> <ชื่อ> [<ชื่อ>...]   รันตามลำดับ หยุดที่ตัวแรกที่ไม่ผ่าน
#
# คำสั่งมาจากไฟล์ .ai-team/qa-commands.json บน branch หลักของ repo เท่านั้น เช่น
#   { "install": "pnpm install --frozen-lockfile", "test": "pnpm test" }
# สคริปต์นี้รับเฉพาะ "ชื่อ" ไม่รับตัวคำสั่ง จึงใช้รันคำสั่งอื่นนอกรายการไม่ได้
# และไม่อ่านไฟล์จาก commit ที่กำลังทดสอบ เพื่อไม่ให้งานที่ถูกทดสอบเปลี่ยนวิธีทดสอบตัวเองได้
# การเพิ่มหรือแก้คำสั่งต้องผ่านการ merge เข้า branch หลักโดยมนุษย์
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
QA_DIR="$ROOT/.ai-team/qa"
CONFIG_PATH=".ai-team/qa-commands.json"
TIMEOUT_SECONDS="${AI_TEAM_QA_TIMEOUT:-1800}"

die() { echo "error: $*" >&2; exit 2; }

command -v python3 >/dev/null || die "ต้องมี python3"

# branch หลักตามที่ remote กำหนด ถ้าหาไม่ได้ให้ใช้ main
default_ref="$(git -C "$ROOT" symbolic-ref --quiet --short refs/remotes/origin/HEAD 2>/dev/null || echo origin/main)"
config="$(git -C "$ROOT" show "$default_ref:$CONFIG_PATH" 2>/dev/null)" \
  || die "ไม่พบ $CONFIG_PATH บน $default_ref ให้มนุษย์เพิ่มไฟล์นี้เข้า branch หลักก่อน"

lookup() {  # lookup <ชื่อ> -> พิมพ์คำสั่ง หรือ exit 1 ถ้าไม่มี
  printf '%s' "$config" | python3 -c '
import json, sys
try:
    data = json.load(sys.stdin)
except ValueError:
    sys.exit(3)
value = data.get(sys.argv[1]) if isinstance(data, dict) else None
if not isinstance(value, str) or not value.strip():
    sys.exit(1)
print(value)' "$1"
}

names() {
  printf '%s' "$config" | python3 -c '
import json, sys
try:
    data = json.load(sys.stdin)
except ValueError:
    sys.exit(3)
print(" ".join(k for k, v in data.items() if isinstance(v, str) and v.strip()))' \
    || die "$CONFIG_PATH บน $default_ref ไม่ใช่ JSON ที่ถูกต้อง"
}

if [ "${1:-}" = "--list" ]; then
  echo "คำสั่งที่ใช้ได้ (จาก $default_ref): $(names)"
  exit 0
fi

ref="${1:-}"
[[ "$ref" =~ ^[0-9a-fA-F]{7,40}$ ]] || die "usage: qa-run.sh <commit-sha> <ชื่อ> [<ชื่อ>...]  หรือ  qa-run.sh --list"
shift
[ "$#" -gt 0 ] || die "ต้องระบุชื่อคำสั่งอย่างน้อยหนึ่งชื่อ ที่ใช้ได้: $(names)"

sha="$(git -C "$ROOT" rev-parse --verify --quiet "$ref^{commit}")" || die "ไม่พบ commit $ref"
snapshot="$QA_DIR/${sha:0:12}"
[ -d "$snapshot" ] || die "ยังไม่มี snapshot ของ $sha ให้รัน .ai-team/bin/qa-snapshot.sh $sha ก่อน"

# ตรวจชื่อทั้งหมดก่อนเริ่มรัน เพื่อไม่ให้รันไปครึ่งทางแล้วพบว่าชื่อผิด
for name in "$@"; do
  [[ "$name" =~ ^[a-z][a-z0-9-]*$ ]] || die "ชื่อคำสั่งไม่ถูกต้อง: $name"
  lookup "$name" >/dev/null || die "ไม่มีคำสั่งชื่อ $name ที่ใช้ได้: $(names)"
done

runner=(bash -c)
if command -v timeout >/dev/null; then runner=(timeout "$TIMEOUT_SECONDS" bash -c); fi

cd "$snapshot"
echo "COMMIT=$sha"
echo "SNAPSHOT=.ai-team/qa/${sha:0:12}"
for name in "$@"; do
  cmd="$(lookup "$name")"
  echo
  echo "=== $name: $cmd"
  rc=0
  "${runner[@]}" "$cmd" || rc=$?
  if [ "$rc" -ne 0 ]; then
    echo
    echo "RESULT $name=FAIL (exit $rc)"
    exit 1
  fi
  echo "RESULT $name=PASS"
done
