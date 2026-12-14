#!/usr/bin/env bash
# สร้างและดู Issue ใน repo ของ project ที่ผูกกัน (เช่น frontend กับ backend ของระบบเดียวกัน)
#
#   .ai-team/bin/related-issue.sh <project> create --title "<หัวข้อบรรทัดเดียว>" --body-file .ai-team/tmp/<ไฟล์>.md
#   .ai-team/bin/related-issue.sh <project> list
#   .ai-team/bin/related-issue.sh <project> view <เลข Issue>
#
# project ที่ใช้ได้คือที่มนุษย์ผูกไว้ในทะเบียนของทีมเท่านั้น (run-lead.sh ส่งรายการมาใน AI_TEAM_RELATED)
# สคริปต์ใช้ token ของ project ปลายทางเอง token ของ project นี้จึงไม่ต้องมีสิทธิ์ใน repo นั้น
# Issue ที่สร้างติด status:pending-approval เสมอ: มนุษย์ต้องอนุมัติก่อนทีมของอีกฝั่งจะเริ่มทำ
# สคริปต์นี้ทำได้เพียงสามอย่างข้างบน ไม่แก้ ไม่ปิด และไม่เปลี่ยน label ของ Issue ในอีก repo
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd -P)"
TMP_DIR="$ROOT/.ai-team/tmp"
MAX_TITLE=200

die() { echo "error: $*" >&2; exit 2; }
usage() { die "usage: related-issue.sh <project> create --title \"<หัวข้อ>\" --body-file .ai-team/tmp/<ไฟล์> | list | view <เลข>"; }

command -v gh >/dev/null || die "ไม่พบคำสั่ง gh"

target="${1:-}"; action="${2:-}"
[[ "$target" =~ ^[a-z0-9][a-z0-9-]*$ ]] || usage
shift 2 || usage

# หา repo ของ project ปลายทางจากรายการที่ run-lead.sh ตั้งไว้: "ชื่อ=owner/repo ชื่อ=owner/repo"
repo=""
for pair in ${AI_TEAM_RELATED:-}; do
  if [ "${pair%%=*}" = "$target" ]; then repo="${pair#*=}"; fi
done
[ -n "$repo" ] || die "project $target ไม่ได้ผูกกับ project นี้ (มนุษย์ผูกได้ที่หน้า Settings ของทีม) ที่ผูกอยู่: ${AI_TEAM_RELATED:-ไม่มี}"
[[ "$repo" =~ ^[A-Za-z0-9][A-Za-z0-9-]*/[A-Za-z0-9_.-]+$ ]] || die "project $target ไม่ได้ระบุ repo เป็น owner/repo ของ GitHub"

# ใช้ token ของ project ปลายทาง ถ้าไม่มีให้ใช้ login กลางของ gh (ไม่ใช้ token ของ project นี้)
unset GH_TOKEN GITHUB_TOKEN GH_ENTERPRISE_TOKEN GITHUB_ENTERPRISE_TOKEN
token_file="${AI_TEAM_PROJECTS:-/srv/ai-team/projects}/$target/.gh-token"
if [ -s "$token_file" ]; then
  GH_TOKEN="$(tr -d '[:space:]' < "$token_file")"
  export GH_TOKEN
fi

case "$action" in
  list)
    [ "$#" -eq 0 ] || usage
    gh issue list --repo "$repo" --state all --limit 40
    ;;

  view)
    [[ "${1:-}" =~ ^[0-9]+$ ]] && [ "$#" -eq 1 ] || usage
    gh issue view "$1" --repo "$repo" --comments
    ;;

  create)
    title=""; body_file=""
    while [ "$#" -gt 0 ]; do
      case "$1" in
        --title) title="${2:-}"; shift 2 || usage ;;
        --body-file) body_file="${2:-}"; shift 2 || usage ;;
        *) usage ;;
      esac
    done
    [ -n "$title" ] && [ "${#title}" -le "$MAX_TITLE" ] || die "ต้องมี --title ยาวไม่เกิน $MAX_TITLE ตัวอักษร"
    case "$title" in -*|*$'\n'*|*$'\r'*) die "--title ต้องเป็นบรรทัดเดียว และไม่ขึ้นต้นด้วยขีด" ;; esac
    [ -n "$body_file" ] && [ -f "$body_file" ] || die "ไม่พบไฟล์ของ --body-file"
    # รับเฉพาะไฟล์ในโฟลเดอร์ชั่วคราวของทีมใน repo นี้ เพื่อไม่ให้ส่งไฟล์อื่นของเครื่องออกไปเป็นเนื้อหา Issue
    body_dir="$(cd "$(dirname "$body_file")" && pwd -P)"
    case "$body_dir/" in "$TMP_DIR"/*) ;; *) die "--body-file ต้องอยู่ใน .ai-team/tmp/ ของ repo นี้" ;; esac
    [ ! -L "$body_file" ] || die "--body-file ต้องไม่เป็น symlink"
    [ -s "$body_file" ] || die "ไฟล์ของ --body-file ว่าง"

    full="$(mktemp "$TMP_DIR/.related-issue.XXXXXX")"
    trap 'rm -f "$full"' EXIT
    {
      cat "$body_file"
      printf '\n\n---\nIssue นี้สร้างโดย Team Lead ของ project `%s` ซึ่งผูกกับ project นี้ รอมนุษย์อนุมัติก่อนเริ่มทำ\n' "${AI_TEAM_PROJECT:-ไม่ทราบชื่อ}"
    } > "$full"
    gh issue create --repo "$repo" --title "$title" --body-file "$full" --label status:pending-approval
    ;;

  *) usage ;;
esac
