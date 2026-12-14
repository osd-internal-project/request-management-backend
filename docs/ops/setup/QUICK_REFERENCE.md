# Quick Reference - Frontend API Setup

## 🚀 Quick Start

```bash
# Terminal 1
cd request-management-backend && make dev-user

# Terminal 2  
cd request-management-backend && make dev-core

# Terminal 3 (optional — outside integrations only)
cd request-management-backend && make dev-external

# Terminal 4
cd request-management-frontend && yarn dev
```

Visit: http://localhost:3000

---

## 📡 Backend Services

| Service | Port | Health Check |
|---------|------|--------------|
| user-service | 3001 | `curl http://localhost:3001/api/v1/health` |
| core-service | 3002 | `curl http://localhost:3002/api/v1/health` |
| external-service | 3003 | `curl http://localhost:3003/api/v1/health` |

external-service is called by outside systems only — nothing in
`src/lib/api/` points at it, and there is no `EXTERNAL_SERVICE_URL`.
See `request-management-backend/docs/api/EXTERNAL_API.md`.

---

## 🔌 API Calls from Server Components

```typescript
// Import entity module
import requests from "@/lib/api/requests";
import approvals from "@/lib/api/approvals";
import users from "@/lib/api/users";
import orgUnits from "@/lib/api/org-units";

// Call functions (returns ApiResult<T>)
const result = await requests.getMyRequests(100);

// Check result
if (result.ok) {
  console.log(result.data);  // ApiResult<T> | undefined
} else {
  console.error(result.error.message);  // ApiError
}
```

---

## 💻 API Calls from Client Components

```typescript
'use client';

import { appApi, adminApi } from "@/lib/api/client";

// Call functions (returns ClientResult<T>)
const result = await appApi("requests?view=mine");

// Check result  
if (result.ok) {
  console.log(result.data);  // T
} else {
  console.error(result.message);  // string
}
```

---

## 📦 Available Entity Modules

### Core Service (port 3002)
- `requests` - getMyRequests(), getInvolvedRequests(), getRequestTypes()
- `approvals` - getApprovalsInbox(), getApproval()
- `admin` - getApprovalMatrix(), getAdminRequestTypes(), getSLAConfig()
- `audit` - getAuditLogs()
- `notifications` - getNotifications()
- `bi` - getBiMenu()

### User Service (port 3001)
- `users` - getKeycloakUsers(), getKeycloakUser()
- `org-units` - getOrgUnits(), getOrgUnitMembers(), getUnassignedUsers()

---

## 🔄 Routing Rules

| Path | Routes to |
|------|-----------|
| `/requests`, `/approvals`, `/notifications`, `/admin/approval-matrix`, `/admin/sla`, `/bi` | **core-service** (3002) |
| `/users`, `/admin/org-units` | **user-service** (3001) |

---

## ✅ Verification

```bash
# Check both services running
lsof -i :3001  # Should show Node process
lsof -i :3002  # Should show Node process

# Run diagnostic
cd request-management
./check-connection.sh
```

---

## 🛠 Environment Variables (Optional)

Create `.env.local` in frontend root to override defaults:

```bash
USER_SERVICE_URL=http://localhost:3001
CORE_SERVICE_URL=http://localhost:3002
```

---

## 📋 Type Imports

```typescript
import type {
  ApiResult,           // Server-side: { ok: true; data: T } | { ok: false; error }
  ClientResult,        // Client-side: { ok: true; data: T } | { ok: false; message }
  Paginated,           // { data: T[]; page; page_size; total }
  KeycloakUser,
  RequestRow,
  ApprovalCase,
  OrgUnitNode,
  AuditLogRow,
} from "@/lib/api/types";
```

---

## 🐛 Common Issues

| Error | Cause | Fix |
|-------|-------|-----|
| "Cannot GET /api/v1/..." | Backend not running | Start with `make dev-core` or `make dev-user` |
| "UNAUTHORIZED" | Not logged in | Login at `/login` |
| "503 Service Unavailable" | Backend down | Check port 3001/3002 |
| "Cannot find module..." | Wrong import path | Use `import requests from "@/lib/api/requests"` |

---

## 📚 Documentation

- Full guide: [FRONTEND_BACKEND_CONNECTION.md](./FRONTEND_BACKEND_CONNECTION.md)
- API reference: [src/lib/api/README.md](../../../../request-management-frontend/src/lib/api/README.md)
- Backend config: `src/lib/backend.ts`
- BFF proxy: `src/app/api/{admin,app}/[...path]/route.ts`
