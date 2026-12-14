@AGENTS.md

## Engines

| Role | Engine | Model |
|---|---|---|
| team-lead | claude | default |
| backend-developer | claude | sonnet |
| business-analyst | claude | sonnet |
| code-reviewer | claude | sonnet |
| devops-engineer | claude | sonnet |
| frontend-developer | claude | sonnet |
| qa-engineer | claude | sonnet |
| system-architect | claude | sonnet |

แก้คอลัมน์ Engine และ Model ได้ทีละ role แล้วรัน `scripts/sync-roles.sh` ของทีมเพื่อให้มีผล Model ของ claude ใช้ได้: `default`, `inherit` (เฉพาะ worker), `opus`, `sonnet`, `haiku`, `fable` หรือรหัสเต็มที่ขึ้นต้นด้วย `claude-`

@.ai-team/roles/team-lead.md
