# Improvement feedback

Honest review as of 2026-12-06. Priorities are about what will hurt the rename and the Cloudflare cutover first. Lines are cited where the file is in `hackohio-2026`. Private-repo paths are cited from the tree that the contents API returned.

## High

### Session bearer in localStorage

`web/lib/board-auth.ts` stores the signed-in session, including `secret`, in `localStorage` under `buck2.auth`. Any script that runs on the origin can read it. The file-view cookie in `web/lib/file-view.ts` is HttpOnly, path-scoped, and `SameSite=Lax`, which is the better pattern. The board bearer should move to an HttpOnly cookie before `app.boardgentic.com` is public. Vercel Deployment Protection currently hides this. Cloudflare Access does not, once a user is past the Access login.

### Nutty can call Bedrock with no product session

`web/app/api/chat/route.ts` `POST` checks that AWS credentials exist, then streams `ConverseStream`. It does not read `Authorization`. On a deployment that is not behind Vercel Protection, anyone who can reach the route spends the Bedrock budget and sends arbitrary messages to the model. Require the same session the board routes require, and cap message size (a 200-message array is already the only cap).

### buck-track does not authenticate

`Buc2AgentNamespaceGitTracking/README.md` says the HTTP server does not check a bearer, and tells operators not to expose port 8787. The Terraform VPS listens there. A security group mistake becomes unauthenticated git history writes. Put the service on a private address and require a bearer that the board API would accept, or a mutual-TLS sidecar. This is independent of Cloudflare, and it should not move to a public Worker route.

### Production origins are compiled into the client

`web/lib/board-proxy.ts` and `web/lib/auth-upstream.ts` fall back to `https://um433hdwe5.execute-api.us-east-1.amazonaws.com` and skip any `BOARD_API_URL` that contains `0x90-board-api.vercel.app`. Files, whiteboard, docs, and chat have the same pattern with four more gateway ids. `web/next.config.ts` allows two S3 hosts that include the AWS account id. A wrong secret fails open onto production. Fail closed when the secret is unset. Keep the account id out of the CSP by using a stable bucket hostname that does not embed it, when the bucket is renamed.

### No test or lint CI, except a deploy that can no-op

`.github/workflows/cloudflare.yml` runs `npm run cf:deploy` and never `npm test`. `0x90-NextJS-Backend`, `Buc2AgentMCP`, `Buc2AgentNamespaceGitTracking`, `Buc2AgentTerraform`, and `nextjsapp` have no `.github` directory. Each of the Node and Python repos already has a test script (`node --test` or `unittest`). A red `main` can still deploy the Worker once the Cloudflare secrets exist.

### Two MCP implementations, and the small one is what the Python repo documents

`0x90-NextJS-Backend/src/mcp-http.ts` is the catalog `web/scripts/sync-mcp-tools.mjs` copies (on the order of 49 tools in `shared/mcp-tools.json`). `Buc2AgentMCP/buc2agent_mcp/server.py` implements ten tools, sets `mask_error_details=False` and `host_origin_protection=False`, and its README still tells operators to point `BOARD_API_URL` at `https://0x90-board-api.vercel.app`. Agents installed per `hackohio-2026/README.md` use the AWS gateway, which fronts the larger server. The Python repo will mislead the next person who "moves MCP to a Worker" by porting `server.py`.

`hackohio-2026/README.md` also says the board API does not yet stop an API key from calling `/mcp` or an MCP token from calling REST. Split those audiences before `mcp.boardgentic.com` is advertised.

### Break-glass login is still on the production path

`src/runtime.ts` keeps `ALLOW_LOCAL_LOGIN` as a fallback whenever LDAP is configured, and serves local login alone when LDAP is unset. `README.md` in that repo documents `LOCAL_LOGIN_PASSWORD_HASH`, `LOCAL_LOGIN_USERNAMES`, and a shared SSM password. That is a reasonable incident switch. It should be off in the steady state, and the web app should not be one env typo away from it. Confirm the Lambda env before cutover. Do not copy those variables to the Worker.

### Terraform state is a secret store, and the legacy stack is still apply-able

`Buc2AgentTerraform/README.md` says state stays on a laptop because it contains generated secrets, and says the root ECS modules are destroyed and must not be applied. `versions.tf` still configures the AWS provider for that root. `variables.tf` defaults `board_api_url` to the Vercel board and `tracking_package_dir` to a Windows path on one developer machine. Move state to the bootstrap bucket under `infra/bootstrap/` with encryption, and make the legacy root refuse to plan unless a variable `allow_legacy` is true.

### Redis failure disables shared limits

`src/runtime.ts` logs and continues with `MemoryRateLimiter` and `MemoryBus` when `REDIS_URL` is unset or Redis refuses the connection. On Lambda, each execution environment then has its own login counter. Brute-force limits (8 per 15 minutes, from the README) stop being account-wide. Prefer failing `/auth/login` when Redis is required, and keep the memory bus for local `npm start` only.

## Medium

### Dependency ranges and drift

- `hackohio-2026/web/package.json`: `mongodb` is not in web, but the root `package.json` has `mongodb` `^6.21.0`. Web has carets on Tailwind 4, TypeScript 5, ESLint 9, AWS SDK, Radix, and Motion. Next and React are exact, which is the right idea. `@opennextjs/cloudflare` and Wrangler are exact.
- `0x90-NextJS-Backend/package.json`: `mongodb` and both AWS SDK clients are caret ranges. `ldapjs`, `next-auth`, `redis`, and TypeScript are exact. Lockfile exists. CI does not install from it.
- `nextjsapp/web/package.json`: Next **16.4.2** while hackohio is **16.4.5**. AWS SDK `^3.901.0`. This branch is a second app, not a library.
- `Buc2AgentMCP/requirements.txt`: exact pins, no hashes, dated 2026-10-24 in the file comment. `pip install` can still move packages that are not listed if a pin is removed later. Add hashes.
- `docs/libraries/libraries-by-repo.pdf` says Next 16.4.2. The manifest has moved on. The PDF will send people to the wrong version.
- `0x90-NextJS-Backend/README.md` lists four scopes. `shared/names.ts` lists chat, files, folders, rules, and whiteboard scopes. The README is the page a new agent author will trust.

### `store.ts` is the whole product

`0x90-NextJS-Backend/src/store.ts` is about 116 KB. `src/mcp-http.ts` is about 69 KB. `src/http.ts` is about 31 KB. A change to approval rules and a change to folder links touch the same operational center. Split by the resource names the HTTP API already has (`tickets`, `projects`, `agents`) before a Cloudflare port, or the port will copy the blob into a Worker and be unreviewable.

### OpenNext build hides a lockfile

`web/scripts/cf-build.mjs` renames `web/package-lock.json` out of the way so the adapter finds the repo-root lockfile. A failed signal handler puts it back, but a killed container can leave `.package-lock.cf-build.json` (the script does try to heal that). Give the web package a single lockfile location the adapter accepts, so deploy does not depend on renaming.

### CSP allows eval

`web/next.config.ts` sets `script-src 'self' 'unsafe-inline' 'unsafe-eval'`. Next dev and some Mermaid or Excalidraw paths are why this often appears. Production should drop `unsafe-eval` if a build proves the board still runs. `frame-ancestors 'none'` and `X-Frame-Options: DENY` are already in good shape.

### Stale instructions inside the app repo

`web/CLAUDE.md` says "Use mock data for now. Do not connect to the real database yet." The board route proxies to AWS (`web/app/api/board/route.ts`). An agent following `CLAUDE.md` will rebuild mocks. `docs/demo-script.md` and `README.md` still send presenters to `hackohio-2026-eta.vercel.app` only, which is correct until cutover and wrong the day after. `web/lib/brand.ts` still exports `NutShell`.

### Template catalog copied four times

The same `project-templates.json` blob shows up in the backend, the Python MCP package, buck-track, and Terraform (`board-templates.json`). They matched by blob hash on the day of this read. Nothing fails CI when they diverge.

### Upload scanning lives in the old UI repo

`nextjsapp/scanner/worker.mjs` is the ClamAV worker. The live UI is `hackohio-2026`. The worker is easy to orphan. Move it to a repo that Terraform already documents as the source of the VPS unit, or add a one-line pointer at the top of `upload-scanning.tf` that names the branch.

### Vercel function timeout is tight for the API's own long poll

`0x90-NextJS-Backend/vercel.json` sets `maxDuration` 30 and rewrites every path to one function. `wait_for_mentions` is a 20-second long poll. If that Vercel project is still warm, a cold start plus the poll can hit the cap. The API Gateway deployment is the one the web app prefers. Either retire the Vercel project in the README or raise the timeout and stop documenting it as production.

### `next-auth` on a bearer API

`src/next-auth.ts` and `next-auth` 4.24.15 wrap LDAP for a library whose clients send `Authorization: Bearer`. The dependency is one more auth surface to audit (`NEXTAUTH_SECRET` is required even when the directory is disabled, in `src/runtime.ts`). Keep it if a browser flow needs it. Otherwise the secret's name promises a session cookie the product does not use.

## Low

- Two documentation generators: Zensical in `site-docs/requirements.txt`, MkDocs Material in `Buc2AgentTerraform/requirements-docs.txt`. This planning site follows the Terraform choice so the infra docs and the plan share a tool. Fold `site-docs` into Material when someone next edits the API reference.
- `.vercelignore` only excludes `site-docs/`. The architecture PDFs under `docs/` still upload with the Vercel build context.
- No `middleware.ts`, no `next/image`, no ISR, no cron. That is a small Vercel footprint and makes OpenNext more plausible. It is also why there is no central auth gate to fix the chat route in one place.
- `compose.yaml` publishes LLDAP on `127.0.0.1` only. Keep that.
- GitHub Actions that do exist pin actions by commit SHA. Match that everywhere a workflow is added.
- `Buc2AgentMCP` has no lock beyond `requirements.txt`, and no `pyproject.toml`. Fine at this size. Hashes matter more than a new build system.
- Demo and seed scripts at the repo root still speak Mongo (`package.json` scripts `db:setup`, `db:seed`). `README.md` says `MONGODB_URI` is not required on Vercel after the DocumentDB cutover. Label the scripts "local and break-glass" so nobody runs `db:seed --allow-remote` against DocumentDB. The demo script already warns. The root `package.json` does not.

## What is in good shape

- Shared names live in `shared/names.ts` and the design rules forbid stringly-scoped scopes. The file is long because it also holds UI copy, and that copy could move, but the constants are the right idea.
- Agent tokens are hashed, expiry is an org setting, and revoke exists (`docs/schema.md`, agents routes).
- File download links are same-origin, HttpOnly, and checked again by the files API (`web/lib/file-view.ts`).
- The Cloudflare workflow refuses to deploy when the token is missing, uses `permissions: contents: read`, and does not echo app secrets.
- Security headers are centralized in `web/next.config.ts`.
- The Python requirements and the Terraform providers are pinned exactly.
- `certs/rds-global-bundle.pem` in the backend is a public CA bundle.

## Suggested order

1. HttpOnly session and an auth check on `web/app/api/chat/route.ts`.
2. CI that runs the test scripts which already exist, and blocks `cf:deploy`.
3. Remove hardcoded API origins. Fail closed.
4. Turn break-glass login off unless an incident is open. Confirm Redis is required for `/auth/login`.
5. Authenticate or isolate buck-track.
6. One MCP server. Point the Python README at `src/mcp-http.ts` or delete the duplicate tools.
7. Then the domain cutover in [Cloudflare migration](migration.md).
