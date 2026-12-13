# Inventory

Read on 2026-12-06. Versions are the ones declared in each repo's manifest, not a lockfile resolution, unless a pin is written with `==` or without a caret. Environment **names** only.

None of the five repos uses Vercel KV, Vercel Blob, Vercel Postgres, the Vercel AI SDK, or the Vercel AI Gateway. None of the trees that were listed contains a cron entry. `hackohio-2026` has no `vercel.json` and no `middleware.ts`. Image optimization through `next/image` is unused in `web/`.

## hackohio-2026

Public. Product UI, local Mongo seed scripts, and a local LLDAP compose file. Live site: `https://hackohio-2026-eta.vercel.app`.

| | |
| --- | --- |
| Framework | Next.js **16.4.5** App Router, React **19.3.1**, TypeScript `^5`, Tailwind CSS `^4`, Node **22** (workflow) |
| Cloudflare adapter | `@opennextjs/cloudflare` **1.20.16**, Wrangler **4.158.0** |
| Other notable pins | `@aws-sdk/client-bedrock-runtime` `^3.1156.0`, `@excalidraw/excalidraw` 0.18.1, TipTap 3.32.0, `yjs` 13.6.33, Mermaid 11.17.2 |
| Root scripts | `mongodb` `^6.21.0` for `db/setup.js`, `db/seed.js`, `db/demo-restore.js` |

### Vercel-specific usage

There is no `vercel.json`. Deployment is the Vercel project bound to this GitHub repo (see `README.md`). `.vercelignore` excludes `site-docs/` from the web build.

| Feature | What the code does |
| --- | --- |
| ISR / static | Every API route under `web/app/api/**` sets `dynamic = "force-dynamic"` and `revalidate = 0`, except `web/app/api/chat/route.ts`, which sets `runtime = "nodejs"` and streams. No incremental static regeneration. |
| Middleware | No `middleware.ts`. |
| Edge vs Node | Chat is explicitly Node. The other routes use the Next default. OpenNext is aimed at a Worker with `nodejs_compat`, not the Vercel Edge runtime. |
| Image optimization | No `next/image` imports under `web/`. |
| Cron | None. |
| KV / Blob / Postgres / AI SDK | None. Nutty calls Amazon Bedrock with the AWS SDK (`web/app/api/chat/route.ts`). |
| Deployment Protection | Documented in `README.md`. Clients that hit the site's own `/mcp` receive `401 Protected deployment`. Agents are told to use the AWS MCP gateway instead. |
| If-Match | `web/lib/board-proxy.ts` sends folder revisions as `x-fs-rev` because Vercel's edge answers `If-Match` itself with 412. |

Security headers, including a Content-Security-Policy that names two S3 hosts, are set in `web/next.config.ts`.

### Env names

From `.env.example`, `README.md`, `web/lib/*`, `web/app/api/chat/route.ts`, `web/next.config.ts`, and `.github/workflows/cloudflare.yml`.

`MONGODB_URI`, `LLDAP_JWT_SECRET`, `LLDAP_KEY_SEED`, `LLDAP_LDAP_USER_PASS`, `LLDAP_LDAP_BASE_DN`, `LLDAP_HTTP_PORT`, `LLDAP_LDAP_PORT`, `TZ`, `NGROK_HOST`, `NEXT_PUBLIC_MCP_URL`, `NEXT_PUBLIC_BOARD_API_URL`, `NEXT_PUBLIC_MULTI_ORG`, `BOARD_API_URL`, `FILES_API_URL`, `WHITEBOARD_API_URL`, `DOCS_API_URL`, `CHAT_API_URL`, `FILES_BUCKET_HOSTS`, `BEDROCK_MODEL_ID`, `BEDROCK_GUARDRAIL_ID`, `BEDROCK_GUARDRAIL_VERSION`, `AWS_REGION`, `AWS_DEFAULT_REGION`, `AWS_BEARER_TOKEN_BEDROCK`, `AWS_ACCESS_KEY_ID`, `AWS_PROFILE`, `MCP_ROUTE_TO_AWS`, `AWS_MCP_GATEWAY_URL`.

CI only: `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`. Build flag: `NEXT_TELEMETRY_DISABLED`.

`README.md` says production should leave `MONGODB_URI` unset. The web app proxies the board to `BOARD_API_URL`. If that value is missing or contains `0x90-board-api.vercel.app`, `web/lib/board-proxy.ts` and `web/lib/auth-upstream.ts` fall through to a hardcoded API Gateway origin.

### Data stores the UI talks to

The UI does not open DocumentDB. It proxies:

| Proxy | Upstream path | Fallback origin in code |
| --- | --- | --- |
| `web/app/api/board`, `web/app/api/site`, `web/app/api/session`, auth | Board HTTP API | `https://um433hdwe5.execute-api.us-east-1.amazonaws.com` |
| `web/app/api/fs` | Files `/fs/*` | `https://nzl07wu6wi.execute-api.us-east-1.amazonaws.com` |
| `web/app/api/wb` | Whiteboard `/wb/v1/*` | `https://td6059qsl2.execute-api.us-east-1.amazonaws.com` |
| `web/app/api/docs-live` | Documents `/docs/v1/*` | `https://m9d6w8cdri.execute-api.us-east-1.amazonaws.com` |
| `web/app/api/workspace-chat` | Chat `/chat/v1/*` | `https://8xirsuul6a.execute-api.us-east-1.amazonaws.com` |

File bytes are in S3. The CSP in `web/next.config.ts` allows `nutshell-prod-files-883501587155.s3.amazonaws.com` and the `us-east-1` virtual-hosted form. Live chat, documents, and whiteboards also open `wss://*.execute-api.us-east-1.amazonaws.com`.

Local dev: MongoDB via `MONGODB_URI` (database name `hackathon` in `shared/names.ts`, `nutshell` when `MONGODB_DB_NAME` is set on the API), and LLDAP from `compose.yaml` (`lldap/lldap:stable`, ports bound to `127.0.0.1`).

### Auth

People sign in through `/auth/login` and `/auth/signup`, which `web/lib/auth-upstream.ts` forwards to the board API. The password is not stored in this repo. The session object (`secret`, `user`) is written to `localStorage` under `buck2.auth` in `web/lib/board-auth.ts`. File links also set an HttpOnly cookie `nutshell_files` scoped to `/api/files` (`web/lib/file-view.ts`).

Agent and API-key bearers (`clw_`) are created by the board API. This app shows them once in the connect wizard.

### External services

Amazon API Gateway (board, files, chat, documents, whiteboard, MCP), Amazon Bedrock (Nova Pro by default, `us.amazon.nova-pro-v1:0`), S3, LLDAP (local and the AWS directory), DocumentDB (indirectly, through the board API), GitHub (commit links in the UI). A second docs toolchain, Zensical `0.0.71`, lives in `site-docs/` and is not the web app.

### Tests and CI

`web` runs `node --test lib/*.test.mjs` (36 test files). The only GitHub workflow is `.github/workflows/cloudflare.yml`. It deploys. It does not lint, typecheck, or test. Checkout and setup-node actions are pinned by commit SHA.

## 0x90-NextJS-Backend

Private. Typed HTTP API and the in-process MCP server. Node `>=22`. TypeScript **7.0.2**.

| Dependency | Declared |
| --- | --- |
| `ldapjs` | 2.3.3 |
| `next-auth` | 4.24.15 |
| `redis` | 6.3.0 |
| `mongodb` | ^6.21.0 |
| `@aws-sdk/client-dynamodb` | ^3.901.0 |
| `@aws-sdk/client-s3` | ^3.1157.0 |
| `@types/node`, `@types/ldapjs` | 26.6.5, 2.2.5 |

`package-lock.json` is present. `npm test` compiles, then runs `node --test`. There is no `.github` directory.

### Vercel

`vercel.json` builds with `npm run build`, publishes `public/`, and rewrites `/(.*)` to `/api`. `api/index.mjs` is one function, `maxDuration` 30, bundling `dist/**`. `README.md` still names production as `https://0x90-board-api.vercel.app`. The web app treats that host as stale and prefers API Gateway. No cron, no KV, no Blob, no Postgres, no AI SDK.

### Env names

From `README.md`, `src/runtime.ts`, and `src/ldap.ts`.

`PORT`, `MONGODB_URI`, `MONGODB_DB_NAME` (named in `hackohio-2026/docs/schema.md`), `NEXTAUTH_SECRET`, `REDIS_URL`, `LLDAP_URL`, `LLDAP_BASE_DN`, `LLDAP_ADMIN_USERNAME`, `LLDAP_ADMIN_PASSWORD`, `LLDAP_HTTP_URL` (Terraform app-task list), `MCP_PUBLIC_URL`, `ALLOW_LOCAL_LOGIN`, `LOCAL_LOGIN_PASSWORD_HASH`, `LOCAL_LOGIN_USERNAMES`, `ALLOW_LOCAL_SIGNUP`, `LOCAL_USERS_TABLE`, `LOCAL_USER_PASSWORD` (seed script only).

AWS SDK clients imply the usual credential chain (`AWS_REGION`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, or a role). Those names were not re-listed from every client file.

### Data stores

- **DocumentDB / Mongo** database `nutshell` or `hackathon`. One `rest_state` document (`_id: "board"`) plus mirror collections. Described in `hackohio-2026/docs/schema.md`. Implementation: `src/mongo-state.ts`, `src/store.ts` (about 116 KB).
- **DynamoDB** tables `nutshell-prod-*` for auth tokens, local users, and the outbox (`src/dynamo-tokens.ts`, `src/dynamo-state.ts`, `src/dynamo-outbox.ts`). Schema table is in `docs/schema.md`.
- **Redis** for rate limits and pub/sub (`src/redis.ts`, `src/pubsub.ts`). If `REDIS_URL` is missing or the connect fails, `src/runtime.ts` falls back to in-memory limits and an in-memory bus.
- **S3** from `folders-direct.ts` and the AWS SDK dependency.
- `certs/rds-global-bundle.pem` is the public Amazon RDS CA bundle, not a private key.

### Auth

LDAP simple bind, then bearer tokens. Human tokens start with `usr_`. Agent tokens start with `clw_`. `next-auth` is wired in `src/next-auth.ts` around that bind. The password is not stored on the board user. Break-glass local login is still compiled in (`src/local-login.ts`, `src/runtime.ts`): scrypt hashes in DynamoDB `local-users`, optional shared hash for an allowlist. Rate limits: login 8 per 15 minutes, signup 5 per hour, other routes 120 per minute (`README.md`).

`POST /mcp` on this process is the MCP server agents actually use (`src/mcp-http.ts`, about 69 KB, on the order of 49 tools). `shared/mcp-tools.json` in hackohio is generated from that file.

### External services

LLDAP, Redis, DocumentDB, DynamoDB, S3, and the sibling HTTP APIs for chat, files, and whiteboards (`src/chat-client.ts`, `src/folders-client.ts`).

## nextjsapp

Private. Default branch named by the team: `nazy-u-nextjs-app-extraction`. That branch was readable. It is an extracted Next UI plus the upload scanner. It is behind `hackohio-2026`.

| | |
| --- | --- |
| `web/package.json` | Next **16.4.2**, React 19.3.1, AWS SDK S3 / SQS / presigner / credential-providers `^3.901.0` |
| Scanner | `scanner/worker.mjs`, `scanner/clamd.mjs`. ClamAV `clamdscan` is a system package, not npm. |
| Vercel | No `vercel.json` on that branch. No `.github`. |
| Lockfile | Not confirmed in this pass. |

The libraries note in `hackohio-2026/docs/libraries/libraries-by-repo.pdf` matches this shape: presigned PUT into quarantine, SQS, a VPS worker, clean bucket. Env names inside `scanner/worker.mjs` were not copied into this pack. Treat the worker as AWS-account configuration (queue URL, bucket names, callback origin) owned by `Buc2AgentTerraform/upload-scanning.tf`.

Do not deploy this branch as Boardgentic. The live UI is `hackohio-2026`.

## Buc2AgentMCP

Private Python process. FastMCP **4.1.0** on Python **3.13** (image pin in the Terraform README: `3.13.12-slim-bookworm`). `requirements.txt` pins direct and transitive packages with `==` as of 2026-10-24. No hashes. No `requirements.lock` beyond that file. No `.github`.

`buc2agent_mcp/server.py` exposes ten tools (`get_board`, `create_ticket`, `move_ticket`, `add_comment`, `link_commit`, `list_project_templates`, `get_project_template`, `create_project`, `get_project_table`, `watch_changes`) and forwards the caller bearer to `BOARD_API_URL`. `PORT` defaults to 8080. `host_origin_protection` is false. `mask_error_details` is false.

This process is the Fargate MCP task. People install against the API Gateway MCP URL, and the tool catalog they see is `src/mcp-http.ts` in the backend, which is a much larger surface. The Python server is a second, smaller implementation of the same idea.

Env names: `BOARD_API_URL`, `PORT`.

## Buc2AgentNamespaceGitTracking

Private. Package name `buck-track`. Node `>=22`. TypeScript **7.0.2** and `@types/node` **26.6.5**, both dev-only. No runtime dependencies. `package-lock.json` is present. No `.github`.

HTTP server (`serve`, default port **8787**) writes immutable version files and, when the board directory is its own git root, one commit per mutation. `README.md` states the HTTP server does not check a bearer token. The ticket API does not call this service. A linked commit on a ticket and a buck-track version are different records.

Terraform copies a local checkout onto the git VPS during apply. `variables.tf` defaults `tracking_package_dir` to a Windows path on one machine.

Env names: none required by `package.json`. Port and root are CLI flags.

## Buc2AgentTerraform

Private. Two generations in one repo.

**Legacy root modules** (`network.tf`, `ecs.tf`, `ec2.tf`, `mcp.tf`, `board.tf`, `upload-scanning.tf`, `secrets.tf`). Terraform **1.16.6**, `hashicorp/aws` **6.69.1**, `hashicorp/random` **3.9.1**, `hashicorp/tls` **4.1.0**. Region `us-east-1`, provider profile `default`. README says this generation is destroyed in AWS and must not be applied for the current path. It described: VPC with two public subnets and no NAT, Fargate app/board/MCP tasks, Redis 7.4.6 with a password and no TLS, LLDAP v0.6.3, a t4g.small VPS (buck-track on 8787, ClamAV), private S3 quarantine and clean buckets, SQS, SSM Session Manager, self-signed TLS on the MCP load balancer. State is local because it contains generated secrets. SSM prefix `/buc2agent/`.

**Current modules** under `infra/`: `bootstrap`, `network`, `platform`, and `services/` (`auth`, `board`, `board-store`, `chat`, `directory`, `docdb`, `docdb-mirror`, `documents`, `event-log`, `files`, `mcp-gateway`, `notifications`, `outbox`, `whiteboard`, `workflows`). README points at Lambda, API Gateway, and DocumentDB, and says not to apply without an explicit approval after `terraform plan`. No Cloudflare provider.

Variable names on the legacy root: `atlas_uri` (sensitive), `app_image`, `mcp_image`, `board_image`, `board_api_url` (default `https://0x90-board-api.vercel.app`), `tracking_package_dir`.

Docs toolchain in this repo: `mkdocs-material==9.6.22` (`requirements-docs.txt`). `mkdocs` itself is not pinned there.

### Data plane the schema already names

From `hackohio-2026/docs/schema.md`, which matches the `infra/services` directory:

| Service | DynamoDB tables (prefix `nutshell-prod-`) | Also |
| --- | --- | --- |
| auth | `auth-tokens`, `auth-agents`, `auth-limits`, `local-users` | |
| files | `fs`, `files` | Object bytes in S3 |
| chat | `messages`, `channels`, `mention-inbox`, `chat` | WebSocket on API Gateway |
| whiteboard | `wb` | WebSocket |
| documents | `docs` | WebSocket, Yjs in the web app |
| event-log | `events`, `event-counters`, `event-dedupe` | |
| outbox | `outbox` | |
| notifications | `deliveries` | |
| workflows | `rules`, `rule-runs`, `rule-rate` | |

Board documents themselves are DocumentDB, not those DynamoDB tables.

## Docs sites that already exist

| Place | Tool | Role |
| --- | --- | --- |
| `hackohio-2026/site-docs` | Zensical 0.0.71 | Public API and MCP reference |
| `Buc2AgentTerraform` | MkDocs Material 9.6.22 | Infra architecture |
| `0x90-NextJS-Backend/docs`, `openapi/` | Markdown and OpenAPI | Agent contract |
| `Buc2AgentNamespaceGitTracking/docs`, `openapi/` | Markdown and OpenAPI | buck-track contract |
| This folder | MkDocs Material 9.6.22 | This planning pack |

The in-product notes and documents features (TipTap, Yjs, files "notes") are product UI, not these sites. The plan for a developer docs area is [In-product documentation](docs-feature.md).
