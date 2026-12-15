# Documentation

Every document for this system lives here, one folder per subject.

| Folder | What is in it |
|---|---|
| [`api/`](./api/) | External (Open) API: [`EXTERNAL_API.md`](./api/EXTERNAL_API.md), the guide, the route index, [`api-spec.md`](./api/api-spec.md) |
| [`api/examples/`](./api/examples/) | curl walkthroughs, webhook receivers, UAT request samples |
| [`api/postman/`](./api/postman/) | Postman collections and environments — written by `yarn postman` |
| [`openapi/`](./openapi/) | OpenAPI JSON — generated, read by tests and the MCP tool catalogue |
| [`spec/`](./spec/) | CTD foundation spec, screen checklist, coverage report (`yarn spec:check`), open questions, backlog; `source/` links to the original spec files |
| [`architecture/`](./architecture/) | System flow, data model, system plane, run numbers, request ↔ module linkage, [`system-overview/`](./architecture/system-overview/), raw request-log structure in [`request-raw/`](./architecture/request-raw/) |
| [`workflows/`](./workflows/) | Workflow per request type (`types/`) and shared sub-flows (`sub/`) |
| [`features/`](./features/) | One document per feature: request flow, CRM, customer intake, disbursement, e-sign, legal contracts, leads, reserve phone, sales email, Teams, product bundles, data lake, Metabase |
| [`access/`](./access/) | Admin guides, permission taxonomy, lead-only access, security checklist |
| [`ops/`](./ops/) | Labs deploy and server setup, UAT scenarios; [`setup/`](./ops/setup/) local setup and connection check, [`simulation/`](./ops/simulation/), one-off [`sql/`](./ops/sql/) |
| [`product/`](./product/) | CRM presentations and manuals, AIYARA system prompts |

Files written by scripts — regenerate them, do not edit by hand:
`openapi/*.json`, `api/EXTERNAL_API_INDEX.md` (`generate-openapi.ts`),
`api/postman/*` (`yarn postman`), `spec/spec-coverage.md` (`yarn spec:check`).
