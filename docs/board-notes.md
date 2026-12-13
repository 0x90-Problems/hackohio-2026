# Board notes

Short cards for the NutShell / Boardgentic board. Each block is one ticket. Paste the title as the card title and the body as the description. Suggested column: Backlog. Suggested tags are in the first line of the body.

---

### Inventory the five repos before any DNS change

Tags: Docs, Platform

Planning pack is in the hackohio-2026 docs site (`docs/inventory.md`). Web app is Next 16.4.5 on Vercel, with an OpenNext Worker already sketched. Board, files, chat, documents, and whiteboards are AWS. No Vercel KV, Blob, Postgres, cron, or AI SDK. Private repos were read via the GitHub API on 2026-12-06. Do not start cutover from memory. Link the inventory page on this card when the docs site is built.

---

### Cut the website over on OpenNext, leave DocumentDB on AWS

Tags: Platform

Worker `boardgentic-web-prod` for the Next app. Do not move DocumentDB, DynamoDB, Redis, API Gateway WebSockets, ClamAV, or buck-track in this card. Hyperdrive cannot speak DocumentDB. Durable Objects would be a rewrite of chat, docs, and whiteboards. Sequence is in `docs/migration.md`. Exit: sign-in, board, file preview, chat socket, whiteboard socket, and Nutty all work on the Worker against the current AWS origins.

---

### Put Cloudflare Access in front of the Worker before dropping Vercel Protection

Tags: Security, Platform

`README.md` depends on Vercel returning `401 Protected deployment`. The Worker comment in `web/wrangler.jsonc` already says Access. `mcp.boardgentic.com` must stay bearer-only so agents are not sent through an interactive login. Rollback is DNS back to Vercel plus `wrangler rollback`.

---

### Replace localStorage session and lock the Nutty route

Tags: Security

`web/lib/board-auth.ts` stores the bearer in `localStorage` (`buck2.auth`). `web/app/api/chat/route.ts` calls Bedrock with no session check. Move the session to an HttpOnly cookie (the files cookie in `web/lib/file-view.ts` is the pattern) and require it on `/api/chat`. Do this before `app.boardgentic.com` is public.

---

### Fail closed when BOARD_API_URL is missing

Tags: Platform

`web/lib/board-proxy.ts` and `web/lib/auth-upstream.ts` embed API Gateway hostnames and ignore a URL that contains `0x90-board-api.vercel.app`. Remove the fallbacks once Worker secrets are set. Update the CSP S3 hosts in `web/next.config.ts` in the same change as any bucket move.

---

### Add CI that runs the tests we already have

Tags: DX

`web` has `npm test` and the only workflow deploys. Backend, MCP, buck-track, Terraform, and nextjsapp have no `.github`. Run test, lint, and typecheck before `cf:deploy`. Pin new actions by SHA the way `.github/workflows/cloudflare.yml` already does.

---

### Decide the one MCP server

Tags: Agents

Agents use `0x90-NextJS-Backend/src/mcp-http.ts` (catalog in `shared/mcp-tools.json`). `Buc2AgentMCP/buc2agent_mcp/server.py` implements ten tools, turns error masking off, and turns host-origin protection off. Do not port the Python file to a Worker and call it the product. Either generate the Python tools from the TypeScript list or mark the Python process as a legacy forwarder.

---

### Confirm break-glass login is off

Tags: Security

`src/runtime.ts` can serve `ALLOW_LOCAL_LOGIN` when LDAP is missing, and keeps it as a fallback when LDAP is set. Confirm the Lambda environment before cutover. Do not copy `LOCAL_LOGIN_PASSWORD_HASH` to the Worker.

---

### Require Redis for login rate limits

Tags: Security

`src/runtime.ts` falls back to an in-memory limiter when Redis is down, so the 8-attempt login limit is per Lambda sandbox. Local `npm start` can keep the memory limiter. Production `/auth/login` should fail if Redis is unreachable.

---

### Stop serving buck-track without a bearer

Tags: Security

`Buc2AgentNamespaceGitTracking` README: the HTTP server on port 8787 does not check a token. Keep it off the public internet. Add a bearer or do not give it a `boardgentic.com` name.

---

### Name hosts on boardgentic.com

Tags: Platform

`app`, `api`, `mcp`, `docs`, `chat`, `live`, plus `staging` and `pr-<n>.preview`. Do not use `<team>.boardgentic.com`. Tenant hosts, if ever, live under `teams.boardgentic.com` or Cloudflare for SaaS. Table is in `docs/namespacing.md`. Worker names: `boardgentic-<service>-<env>`. Leave AWS tables on `nutshell-prod-*` for now.

---

### Add /v1 without breaking current clients

Tags: API

Chat, documents, and whiteboards already use `/chat/v1`, `/docs/v1`, and `/wb/v1`. Board REST has no version. Alias `/v1/...` to today's paths. MCP stays `https://mcp.../mcp` with no version segment. Keep headers `x-nutshell-team` and `x-nutshell-org` until a later card accepts `x-boardgentic-*` as well.

---

### New Terraform stack for Cloudflare, separate state

Tags: Platform

`Buc2AgentTerraform/versions.tf` is AWS only. Legacy root state contains secrets and must not gain the Cloudflare token. New root `infra/cloudflare/`, pin the provider, plan in CI, apply with a reviewer. Do not apply the destroyed ECS modules. `variables.tf` still defaults `board_api_url` to Vercel and `tracking_package_dir` to a Windows path.

---

### Spike Bedrock inside the Worker

Tags: Platform, AI

Nutty streams Amazon Nova via the AWS SDK in `web/app/api/chat/route.ts`. Workers have no `AWS_PROFILE`. Workers AI is not Nova. Either the stream fits the Worker limits or Nutty keeps calling a Lambda. Decide before promising the assistant on `app.boardgentic.com`.

---

### Handbook data model on D1 and R2

Tags: Docs

New books, pages, revisions, assets, and ACLs. Bodies in R2 bucket `boardgentic-docs-assets-prod`. Rows in D1 `boardgentic-docs-prod`. Do not put this in DocumentDB. Do not replace the Yjs documents editor in the same milestone. Spec: `docs/docs-feature.md`.

---

### Scopes docs:read, docs:write, docs:publish

Tags: Docs, Agents

Add them to `shared/names.ts` and `0x90-NextJS-Backend/src/names.ts` together. `docs:publish` is people-only, same rule as `folders:share`. Agents can draft with `write_doc_page` and cannot publish.

---

### MCP tools for handbooks

Tags: Docs, Agents

`list_doc_books`, `read_doc_page`, `write_doc_page`, `publish_doc_page`, `search_docs`, `upload_doc_asset`. Implement in `src/mcp-http.ts`, then run `web/scripts/sync-mcp-tools.mjs`. `read_note` stays the files tool.

---

### Handbook UI

Tags: Docs, UI

List, read, edit, history, upload. Primary red only for Publish. Empty and no-team states use the copy in `shared/names.ts` (`NO_TEAM`). Avoid colliding with the live `/docs/[id]` editor. Prefer `/books` if both ship together.

---

### Handbook search index

Tags: Docs

Queue `boardgentic-docs-index-prod` writes FTS5 on publish, not on every keystroke. Search returns published pages the caller can read. It is allowed to lag. The page body the reader opens comes from the published revision pointer, not from the index.

---

### Retire the Vercel project after an observation window

Tags: Platform

DNS TTL 120 seconds. Smoke the list in `docs/migration.md`. Keep `hackohio-2026-eta.vercel.app` until that window ends. Then delete the Vercel project so Deployment Protection is not a surprise dependency. Update `README.md` and `docs/demo-script.md` in that same card.

---

### Point the libraries PDF and the backend README at current versions

Tags: Docs

`docs/libraries/libraries-by-repo.pdf` says Next 16.4.2. `web/package.json` is 16.4.5. Backend README lists four scopes. `shared/names.ts` has the live list. `web/CLAUDE.md` still says to use mock data.

---

### Archive or rebase nextjsapp

Tags: DX

`nextjsapp` on `nazy-u-nextjs-app-extraction` is Next 16.4.2 plus `scanner/`. The live UI is hackohio-2026. The ClamAV worker is the piece that must not be lost. Move the scanner or document the branch in `upload-scanning.tf`. Do not deploy nextjsapp as Boardgentic.

---

### Split store.ts before anyone ports it

Tags: DX

`0x90-NextJS-Backend/src/store.ts` is about 116 KB and `src/mcp-http.ts` about 69 KB. Split along tickets, projects, and agents before a new runtime. Not a blocker for the website cutover.

---

### One copy of project-templates.json

Tags: DX

The same blob is in the backend, Buc2AgentMCP, buck-track, and Terraform. They matched on 2026-12-06. Add a check so they cannot drift, or generate the copies.

---

### Palette and name pass for Boardgentic

Tags: UI, Docs

Colors stay the scarlet in `web/app/globals.css` (`#bb0620`) and `docs/palette.md`. No blue or purple. `PRODUCT_NAME` in `web/lib/brand.ts` is still NutShell. Rename copy when the domain is live, not before the Worker is proven.
