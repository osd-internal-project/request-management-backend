# Frontend-Backend Connection Guide

## ✅ Status

Both backend services are running and health checks pass:
- ✓ user-service: http://localhost:3001/api/v1/health → 200 OK
- ✓ core-service: http://localhost:3002/api/v1/health → 200 OK
- ✓ external-service: http://localhost:3003/api/v1/health → 200 OK (not used by the frontend)

## Architecture

### Two API Layers

The frontend has **two distinct API calling patterns**:

```
┌─────────────────────────────────────────────────────────────┐
│                    Next.js Frontend                         │
├─────────────────────────────────────────────────────────────┤
│                                                             │
│  Server Pages/Components          Client Components        │
│  ↓                               ↓                         │
│  src/lib/api/core.ts            src/lib/api/client.ts     │
│  (Direct to backend)             (Via BFF proxy)          │
│  ↓                               ↓                         │
│  fetch("http://localhost:3001")  fetch("/api/app/...")    │
│  fetch("http://localhost:3002")  fetch("/api/admin/...") │
│  ↓                               ↓                         │
│  ┌──────────────────────────────────────────────────┐     │
│  │         Backend Services                         │     │
│  ├──────────────────────────────────────────────────┤     │
│  │                                                  │     │
│  │  port 3001 - user-service                       │     │
│  │  • /api/v1/users/keycloak                       │     │
│  │  • /api/v1/admin/org-units                      │     │
│  │  • /api/v1/admin/users/unassigned               │     │
│  │                                                  │     │
│  │  port 3002 - core-service                       │     │
│  │  • /api/v1/requests                             │     │
│  │  • /api/v1/approvals                            │     │
│  │  • /api/v1/admin/approval-matrix                │     │
│  │  • /api/v1/admin/audit                          │     │
│  │  • /api/v1/notifications                        │     │
│  │                                                  │     │
│  └──────────────────────────────────────────────────┘     │
│                                                             │
│  BFF Proxy Routes (src/app/api/)                          │
│  • /api/app/[...path] → core-service or user-service     │
│  • /api/admin/[...path] → core-service or user-service   │
│                                                             │
└─────────────────────────────────────────────────────────────┘
```

## Server-Side API Calls (from page components)

Use `src/lib/api/core.ts` and entity modules:

```typescript
// File: src/app/pages/admin/users/page.tsx
import users from "@/lib/api/users";
import type { KeycloakUser } from "@/lib/api/types";

export default async function AdminUsersPage() {
  // Server-side call - reads cookies with next/headers
  const result = await users.getKeycloakUsers({ page: 1, page_size: 50 });
  
  if (!result.ok) {
    return <div>Error: {result.error.message}</div>;
  }
  
  return <div>{result.data.data.length} users</div>;
}
```

**Available Entity Modules:**

```typescript
import requests from "@/lib/api/requests";      // GET /requests, /request-types
import approvals from "@/lib/api/approvals";    // GET /approvals/inbox
import users from "@/lib/api/users";            // GET /users/keycloak
import orgUnits from "@/lib/api/org-units";     // GET /admin/org-units
import audit from "@/lib/api/audit";            // GET /admin/audit
import admin from "@/lib/api/admin";            // GET /admin/approval-matrix
import notifications from "@/lib/api/notifications"; // GET /notifications
```

## Client-Side API Calls (from client components)

Use `src/lib/api/client.ts` for client components:

```typescript
// File: src/components/my-component.tsx
'use client';

import { appApi } from "@/lib/api/client";
import { useEffect, useState } from "react";

export function MyComponent() {
  const [data, setData] = useState(null);
  
  useEffect(() => {
    // Client-side call through BFF proxy
    appApi<any>("requests?view=mine").then(result => {
      if (result.ok) {
        setData(result.data);
      }
    });
  }, []);
  
  return <div>{/* render data */}</div>;
}
```

**BFF Proxy Functions:**

```typescript
// Routes to /api/app/... proxy
import { appApi } from "@/lib/api/client";
await appApi<T>("path/to/endpoint", { method: "GET" });

// Routes to /api/admin/... proxy  
import { adminApi } from "@/lib/api/client";
await adminApi<T>("path/to/endpoint", { method: "GET" });
```

## Service Routing

The frontend automatically routes API calls to the correct backend service based on path prefix:

| Path | Routes to | Service |
|------|-----------|---------|
| `/requests`, `/request-types`, `/reports` | core-service | port 3002 |
| `/approvals`, `/admin/approval-matrix` | core-service | port 3002 |
| `/notifications` | core-service | port 3002 |
| `/bi`, `/admin/bi` | core-service | port 3002 |
| `/customers`, `/leads`, `/opportunities`, `/quotations`, `/sale-orders` | core-service | port 3002 |
| `/admin/crm`, `/admin/request-types`, `/admin/api-keys` | core-service | port 3002 |
| `/admin/sla-configs`, `/admin/holiday-calendars` | core-service | port 3002 |
| `/users/*` | user-service | port 3001 |
| `/admin/org-units` | user-service | port 3001 |
| `/admin/users/*` | user-service | port 3001 |
| Everything else | user-service | port 3001 |

The list in `backend.ts` is the authority; this table is a summary of it. Run
`yarn spec:check` in the backend to verify the two still agree — it reports both
a prefix the frontend is missing and a prefix that no service serves any more.

**Configuration:** `src/lib/backend.ts`

```typescript
const CORE_SERVICE_PREFIXES = [
  "/approvals", "/bi", "/customers", "/leads", "/opportunities",
  "/quotations", "/sale-orders", "/notifications", "/requests",
  "/request-types", "/reports", "/admin/api-keys",
  "/admin/approval-matrix", "/admin/bi", "/admin/crm",
  "/admin/request-types", "/admin/sla-configs", "/admin/holiday-calendars",
];

export function serviceUrlFor(path: string): string {
  return CORE_SERVICE_PREFIXES.some(prefix => path.startsWith(prefix))
    ? CORE_SERVICE_URL      // http://localhost:3002
    : USER_SERVICE_URL;     // http://localhost:3001
}
```

## external-service is not part of this

There is a third backend service on port 3003, and the frontend never calls it.

It is the outward-facing API: other systems reach it directly with an `rfk_` API
key plus an `X-Acting-User` header naming the person they act for. No browser,
no cookie, no BFF proxy — so there is deliberately no `EXTERNAL_SERVICE_URL`
here, and its `/request`, `/crm`, `/approval` and `/mcp` prefixes must not be
added to `CORE_SERVICE_PREFIXES`.

What the screens *do* own is issuing the keys, and that stays on core-service at
`/admin/api-keys` — external-service only redeems them. See
`request-management-backend/docs/api/EXTERNAL_API.md`.

## Environment Variables

Frontend configuration in `src/lib/backend.ts`:

```typescript
export const USER_SERVICE_URL = 
  process.env.USER_SERVICE_URL ?? "http://localhost:3001";

export const CORE_SERVICE_URL = 
  process.env.CORE_SERVICE_URL ?? "http://localhost:3002";

export const BACKEND_PREFIX = "/api/v1";
```

**To override defaults**, create `.env.local` in frontend root:

```bash
# .env.local
USER_SERVICE_URL=http://your-user-service-host:3001
CORE_SERVICE_URL=http://your-core-service-host:3002
```

## Type Safety

All API responses are typed:

```typescript
import type { 
  ApiResult,
  Paginated,
  KeycloakUser,
  RequestRow,
  ApprovalCase,
  OrgUnitNode,
} from "@/lib/api/types";

// Server-side
const result: ApiResult<Paginated<RequestRow>> = 
  await requests.getMyRequests(100);

// Client-side
const result: ClientResult<Paginated<RequestRow>> = 
  await appApi<Paginated<RequestRow>>("requests?view=mine");
```

## Error Handling

### Server-Side (core.ts)

```typescript
const result = await requests.getMyRequests();

if (result.ok) {
  console.log(result.data.data);
} else {
  console.error(result.error.code, result.error.message);
  // result.error.details has field-level errors
}
```

### Client-Side (client.ts)

```typescript
const result = await appApi("requests?view=mine");

if (result.ok) {
  console.log(result.data);
} else {
  console.error(result.message);
  // No detailed error structure - just message string
}
```

## BFF Proxy Routes

### Admin API (`/api/admin/...`)

```typescript
src/app/api/admin/[...path]/route.ts
```

Forwards to backend:
- `/api/admin/org-units` → user-service
- `/api/admin/approval-matrix` → core-service
- `/api/admin/audit` → core-service
- etc.

### App API (`/api/app/...`)

```typescript
src/app/api/app/[...path]/route.ts
```

Forwards to backend:
- `/api/app/requests` → core-service
- `/api/app/approvals/inbox` → core-service
- `/api/app/users/keycloak` → user-service
- etc.

## Starting Development

```bash
# Terminal 1 - Backend user-service
cd request-management-backend
make dev-user
# Listening on http://localhost:3001

# Terminal 2 - Backend core-service
cd request-management-backend
make dev-core
# Listening on http://localhost:3002

# Terminal 3 - Backend external-service (optional, outside integrations only)
cd request-management-backend
make dev-external
# Listening on http://localhost:3003

# Terminal 4 - Frontend
cd request-management-frontend
yarn dev
# Listening on http://localhost:3000
```

## Troubleshooting

### Error: "Cannot GET /api/v1/requests"

**Cause:** Backend service not running or wrong port
**Fix:** Start backend service with `make dev-core` or `make dev-user`

### Error: "UNAUTHORIZED: ต้องเข้าสู่ระบบก่อนใช้งาน"

**Cause:** User not logged in or session expired
**Fix:** Login first at http://localhost:3000/login

### Error: "503 Service Unavailable"

**Cause:** Backend not responding, check if services are running
**Fix:** Verify with `curl http://localhost:3001/api/v1/health`

### 404 on wrong service

**Cause:** Path prefix not in `CORE_SERVICE_PREFIXES`, routing to wrong service
**Fix:** Check routing rules in `src/lib/backend.ts`, add path prefix if needed.
Run `yarn spec:check` in the backend — it names both the missing prefix and any
prefix left behind after its routes moved.

## Health Checks

Test backend services:

```bash
# User service
curl http://localhost:3001/api/v1/health

# Core service  
curl http://localhost:3002/api/v1/health

# External service (only if outside integrations are being worked on)
curl http://localhost:3003/api/v1/health
```

Expected response:
```json
{"status":"ok","service":"user-service"}
{"status":"ok","service":"core-service"}
{"status":"ok","service":"external-service"}
```

## Files

- **API Configuration:** `src/lib/backend.ts`, `src/lib/api/core.ts`, `src/lib/api/client.ts`
- **Entity Modules:** `src/lib/api/{requests,approvals,users,org-units,audit,admin,notifications}/`
- **Type Definitions:** `src/lib/api/types.ts`
- **BFF Proxies:** `src/app/api/{admin,app}/[...path]/route.ts`

## Summary

✅ **Frontend connects to 2 backend services:**
- user-service (port 3001) for user/org data
- core-service (port 3002) for requests/approvals/notifications

✅ **Two API calling patterns:**
- Server-side: Direct call, type-safe results
- Client-side: Through BFF proxy, simple string errors

✅ **Automatic service routing:** Based on path prefix, no configuration needed

✅ **Type-safe:** Full TypeScript support across all API calls
