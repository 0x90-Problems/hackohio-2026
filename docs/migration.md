# Vercel to Cloudflare migration

The move that is already started is the **website**. The board is already on AWS. Treating "migrate NutShell to Cloudflare" as "recreate DocumentDB, API Gateway WebSockets, ClamAV, and git on Workers" would throw away a working data plane and block the rename. This plan moves the web host first, puts `boardgentic.com` in front of it, and leaves VPC-bound stores on AWS until a later, separate project rewrites them.

Nothing in this page is an instruction to apply Terraform, change DNS, or deploy.

## Where each component goes

| Component today | Cloudflare target | When |
| --- | --- | --- |
| `hackohio-2026` web, Next.js 16 App Router | **Workers via OpenNext** (`@opennextjs/cloudflare`, already in `web/package.json`). Worker name becomes `boardgentic-web-prod`. | First production cutover |
| vinext | Not the first path. vinext targets Vite-based Next apps. This repo is the Next App Router with Turbopack root set to the monorepo (`web/next.config.ts`) and a custom OpenNext build. Revisit vinext only if OpenNext cannot ship Next 16.4. |
| `site-docs` (Zensical static HTML) | **Cloudflare Pages** project `boardgentic-docs`, or a Worker serving the built `site/`. | With the domain, independent of the app |
| Preview of the web app | Workers preview URLs **off** today (`preview_urls: false` in `web/wrangler.jsonc`). Turn on **versioned preview** per PR, hostname under `preview.boardgentic.com`. | Before Vercel preview is retired |
| Board HTTP API (`0x90-NextJS-Backend` on API Gateway + Lambda in the VPC) | Stay on **Lambda**. A Worker may proxy `api.boardgentic.com` to it. Do not port `mongodb` or `ldapjs` onto a Worker. | Proxy only, optional |
| DocumentDB `rest_state` | Stay. **D1 is not a target** for the board document. Hyperdrive speaks Postgres and MySQL, not DocumentDB. | No migration in this plan |
| DynamoDB tables | Stay. A Worker must not become the writer. | No migration in this plan |
| S3 file bytes and presigned URLs | Stay for the cutover. **R2** is the target for *new* docs assets ([docs feature](docs-feature.md)), not a big-bang copy of `nutshell-prod-files-*`. | Later, per bucket |
| Redis rate limits and `/events` pub/sub | Stay on Redis while the API stays on Lambda. **Hyperdrive does not front Redis.** Durable Objects are the Cloudflare replacement if the API itself moves. | Only if the API moves |
| API Gateway WebSockets (chat, documents, whiteboards) | Stay. Cloudflare equivalent is **Durable Objects** with a hibernating WebSocket. That is a rewrite of three services, not an adapter flag. | Separate project |
| MCP gateway | Stay on API Gateway until a Worker route at `mcp.boardgentic.com` reverse-proxies it. The Python FastMCP container can later run as a **Cloudflare Container** or remain on Fargate. Containers are the fit for a long-lived Python process. A Worker is a fit for the stateless JSON-RPC forwarder if cold-start and the 10-tool drift are fixed first. | After the web cutover |
| Nutty / Bedrock streaming | Stay invoked **from the Node server or a Lambda**, not from the Worker isolate, until a spike proves the AWS SDK stream fits the Worker CPU budget. **Workers AI is not a stand-in for Nova Pro.** | Spike before relying on it |
| LLDAP | Stay in the VPC. **Cloudflare Access** can sit in front of the website. It does not replace the product's `usr_` / `clw_` bearers. | Access in phase 1 |
| ClamAV on the VPS | Stay. Workers have no ClamAV. A Queue plus a Container is the later shape. | Unchanged |
| buck-track on the VPS disk | Stay. Git history needs a filesystem. Durable Objects are the wrong store. | Unchanged |
| SQS scan queue | Stay, or **Cloudflare Queues** only if the scanner moves with it. | Unchanged |
| Secrets in SSM and Vercel | **Worker secrets** and **Workers KV is not a secret store**. Use `wrangler secret` or Terraform `cloudflare_worker_secret`. CI already refuses to inline app secrets (`.github/workflows/cloudflare.yml`). | With the Worker |
| Terraform | Add the **`cloudflare/cloudflare`** provider in a new stack `infra/cloudflare/`, state separate from the AWS state that currently holds generated secrets. | Before any `apply` |
| Turnstile | On public signup and login forms once the site is off Vercel Deployment Protection. | With public DNS |
| Cron | No Vercel cron exists to port. Scheduled Workers only if a job is added later. | None now |

## Blockers

1. **DocumentDB is inside a VPC, and the board is one large document.** Workers cannot open that cluster. Hyperdrive cannot. D1 would require splitting `rest_state` (`src/store.ts`, `src/mongo-state.ts`) into rows. That is a new backend, not a hosting change.
2. **Live collaboration is API Gateway WebSockets.** `web/next.config.ts` allows `wss://*.execute-api.us-east-1.amazonaws.com` for chat, documents, and whiteboards. A Worker request does not hold those sockets. Durable Objects would replace three services (`infra/services/chat`, `documents`, `whiteboard`).
3. **Nutty streams Bedrock from the Node runtime** (`web/app/api/chat/route.ts`) using `AWS_PROFILE` or a bearer. Workers have no shared AWS profile, and a long `ConverseStream` can exceed the Worker CPU and wall-time budget. Workers AI does not serve `us.amazon.nova-pro-v1:0`.
4. **Redis is part of correctness for limits and live events.** `src/runtime.ts` already falls back to memory when Redis is down. On Workers that fallback is per isolate, so login limits and `GET /events` streams would lie. Hyperdrive is not a Redis proxy.
5. **Vercel behavior is load-bearing in two places.** Deployment Protection is the only thing returning `401 Protected deployment` on the site URL (`README.md`). `If-Match` is rewritten by Vercel's edge, which is why `web/lib/board-proxy.ts` uses `x-fs-rev`. Leaving Vercel without Cloudflare Access, and without re-checking conditional requests, changes who can call `/api/chat` and whether folder saves collide.
6. **OpenNext build is already special-cased.** `web/scripts/cf-build.mjs` hides `web/package-lock.json` so the adapter sees the repo root. Next 16 plus two lockfiles is a fragile build. vinext would be a second migration, not a shortcut around this.
7. **`vercel.json` on the API is a 30-second catch-all function.** `wait_for_mentions` long-polls for about 20 seconds (`shared/mcp-tools.json`). SSE on `/events` wants a stream. If anyone later runs that function as a Worker, both patterns need Durable Objects or they will be cut off. Leaving the API on Lambda avoids this.
8. **Hardcoded AWS origins.** `web/lib/board-proxy.ts` embeds four execute-api hostnames and skips `0x90-board-api.vercel.app`. A DNS cutover that only changes the website still depends on those URLs and on the S3 hosts in the CSP.
9. **Presigned S3 URLs and R2 are different hosts.** Moving bytes before the CSP and `FILES_BUCKET_HOSTS` allow-list change will break previews.
10. **Local Terraform state contains secrets** (`Buc2AgentTerraform/README.md`). Adding a Cloudflare provider to that state file mixes a new token into a state that already has generated passwords. Use a new state.

## Terraform

New root `infra/cloudflare/` in `Buc2AgentTerraform`, applied only after a reviewed plan. Suggested resources, names from [Domain names](namespacing.md):

- `cloudflare` provider, API token with the smallest scope that can edit this zone and these Workers. Token in CI as `CLOUDFLARE_API_TOKEN`, account as `CLOUDFLARE_ACCOUNT_ID` (already the secret names in `.github/workflows/cloudflare.yml`).
- `cloudflare_workers_script` or a Wrangler deploy from CI. Prefer CI `wrangler deploy` so OpenNext's output layout stays in `web/`. Terraform then owns DNS, Access, and R2/D1 for the docs feature, not the Next bundle.
- `cloudflare_workers_custom_domain` or a route on the zone for `app.boardgentic.com`.
- `cloudflare_zero_trust_access_application` in front of `app`, `preview`, and `mcp` until product auth is enough on its own.
- `cloudflare_r2_bucket` and `cloudflare_d1_database` only when the docs feature starts. Empty buckets are cheap. Creating them is still an account change, so it waits for an explicit apply.
- Do not import the AWS modules into the Cloudflare state.

Provider version: pin exactly, the same way `versions.tf` pins `hashicorp/aws` to `6.69.1`. Pick the pin on the day someone opens the stack, from a release at least a week old, and commit `.terraform.lock.hcl`.

## CI/CD

Keep `.github/workflows/cloudflare.yml` as the production deploy, with these changes when implementation starts:

- Run `npm test`, `npm run lint`, and `npm run typecheck` in `web/` **before** `cf:deploy`. Today the workflow deploys and does nothing else.
- Deploy production only from `main`. Add a second job for pull requests that runs `cf:build` and `wrangler versions upload` (or `opennextjs-cloudflare preview`) and comments the preview hostname. `preview_urls` is currently false.
- Keep `persist-credentials: false` and the SHA-pinned actions.
- Pass only `NEXT_PUBLIC_*` as build-time variables. Everything else is a Worker secret, set outside the workflow log.
- Add the same test job to `0x90-NextJS-Backend`, `Buc2AgentMCP`, and `Buc2AgentNamespaceGitTracking`. They have no workflow directory today.
- Terraform plan on pull request, apply on `main` with a GitHub environment that requires a reviewer. The repo README already forbids unattended apply.

## Secrets

| Secret | Where it should live after the web cutover |
| --- | --- |
| `BOARD_API_URL`, `FILES_API_URL`, `WHITEBOARD_API_URL`, `DOCS_API_URL`, `CHAT_API_URL` | Worker secrets. Delete the hardcoded fallbacks in `web/lib/board-proxy.ts` once the secrets are set, so a missing secret fails closed. |
| Bedrock credentials | A Worker secret only if the spike runs Bedrock inside the Worker. Otherwise keep them on the runtime that calls Bedrock, not in the browser and not in `NEXT_PUBLIC_*`. |
| `NEXTAUTH_SECRET`, LDAP admin password, `MONGODB_URI`, Redis URL, local-login hash | Stay in Lambda env / SSM. They are not Worker secrets. |
| `CLOUDFLARE_API_TOKEN` | GitHub environment `cloudflare`, already referenced. Scope it to this account's Workers and the `boardgentic.com` zone. |
| Terraform `atlas_uri` and generated SSM passwords | Stay out of the Cloudflare state. |

`wrangler.jsonc` already says settings and keys are Worker secrets and must not be committed. Keep that.

## DNS and cutover

Do this only when Access is enforcing and a production Worker has passed the checks below. Lower the TTL on the records a day before the change, to 120 seconds.

1. Zone `boardgentic.com` on Cloudflare (authoritative DNS). Leave the registrar pointed at the Cloudflare nameservers.
2. `app.boardgentic.com` as a proxied CNAME or Worker custom domain to `boardgentic-web-prod`.
3. `www` redirects to `app` or to a Pages marketing site. Apex can be the marketing site. See [namespacing](namespacing.md).
4. Keep `hackohio-2026-eta.vercel.app` resolving to Vercel until the observation window ends.
5. Smoke: sign-in, board load, ticket move, file preview (CSP and presigned host), chat socket, whiteboard socket, docs socket, Nutty stream, MCP install URL still the AWS gateway, agent token create and revoke.
6. Point any human-facing link in `README.md` and `site-docs` at `https://app.boardgentic.com` only after smoke passes.
7. Remove the Vercel project **after** a second observation window, not in the same change as DNS.

Vercel Deployment Protection goes away when traffic leaves Vercel. Access must already be on, or the site and `/api/chat` are on the public internet with the gaps in [Improvement feedback](improvements.md).

## Rollback

- DNS: point `app.boardgentic.com` back at the Vercel CNAME. With a 120-second TTL this is the fast path.
- Worker: `wrangler rollback` to the previous version. Do not delete the Worker.
- Leave AWS API Gateway, DocumentDB, and S3 untouched in either direction, so rollback does not restore a database.
- Feature flags are unnecessary for the first cutover if the Worker and Vercel both proxy the same `BOARD_API_URL`.
- If Access misroutes, bypass the Access app rather than deleting the Worker route, so the origin stays known.

## Phases

Phases are ordered by dependency. They are not calendar estimates.

| Phase | Exit |
| --- | --- |
| 0. Freeze the inventory | This pack reviewed. Secret names listed. No new Vercel features added. `nextjsapp` marked as not production. |
| 1. Worker parity on `workers.dev` | `npm run cf:build` from a clean checkout. Access application in front. Sign-in, board, files, chat, whiteboard, docs, and Nutty exercised against the same AWS origins production uses. `If-Match` / `x-fs-rev` rechecked. Bedrock either works inside the Worker or is explicitly proxied to Lambda. |
| 2. Preview | Pull requests get a hostname on `preview.boardgentic.com`. Tests run before deploy. |
| 3. Domain cutover | `app.boardgentic.com` serves the Worker. Vercel stays up. Observation window, then Vercel project removed. |
| 4. Docs feature storage | New D1 database and R2 bucket for [in-product docs](docs-feature.md). No board data copied. |
| 5. Optional AWS edge names | `api.`, `mcp.`, `files.` hostnames on Cloudflare proxy to existing API Gateway. Origins unchanged. |
| 6. Reconsider data-plane moves | Only with a written design for Durable Objects (sockets), Redis replacement, and the `rest_state` split. Out of scope until phase 3 is stable. |

## Risks

- **Two frontends.** `nextjsapp` at Next 16.4.2 and `hackohio-2026` at 16.4.5. Shipping the extraction branch would drop whiteboard, docs, and org work that landed only in hackohio.
- **Two MCP servers.** Python FastMCP (10 tools) and `src/mcp-http.ts` (the real catalog). A Worker rewrite that starts from `Buc2AgentMCP` would ship the smaller set.
- **Silent origin fallback.** A Worker with a wrong `BOARD_API_URL` that still contains `vercel.app` will call the hardcoded gateway (`web/lib/board-proxy.ts`). That hides misconfiguration.
- **Access plus product auth.** Access protects humans in a browser. MCP clients and `clw_` tokens must keep working without an Access cookie. Split hostnames (`app` behind Access, `mcp` token-only) so agents are not forced through an interactive login.
- **Cost of running both.** Until Vercel is removed, the team pays Vercel and Workers. AWS (Lambda, API Gateway, DocumentDB, DynamoDB, S3, NAT or public IPv4, the VPS) does not shrink because the website moved.
- **CSP and account id.** The S3 hostname in `web/next.config.ts` includes the AWS account id. Changing buckets means changing that header in the same release.

## Rough cost

These are order-of-magnitude notes from public list prices, not a quote. Hackathon traffic is small.

- **Workers Paid** is the plan that custom domains and longer CPU need. The monthly subscription is about **$5**. Requests beyond the included bucket are fractions of a cent per thousand. A Next.js Worker invokes on every document and RSC request, so this is the line to watch, and it is still small next to a VPC.
- **Pages** for the static docs site fits in the free or Workers bundle at this size.
- **R2** for a docs bucket: storage about **$0.015 / GB-month**, and egress to the internet is the reason to prefer it later over S3 for public docs assets. A few gigabytes is about a dollar.
- **D1** for docs metadata: included rows and reads on the paid plan cover a documentation corpus. This is not the cost of DocumentDB.
- **Durable Objects** only show up if sockets move. Requests plus duration. Do not budget this until phase 6.
- **Access**: a small team is typically inside the free seat tier. Price seats before putting contractors on it.
- **Workers AI** is a different bill (neurons) and does not replace the Bedrock invoice if Nova stays.
- **AWS that remains:** API Gateway, Lambda, DocumentDB, DynamoDB, S3, and the VPS. The legacy ECS estimate in the Terraform README was about **$1.51 / day** before the VPS grew to `t4g.small`, and that generation is described as destroyed. The serverless stack's DocumentDB instance is the expensive line, and this migration does not remove it.
- **Vercel** after cutover should go to **$0** by deleting the project. Until then it is an extra subscription.
- **Net:** phase 3 adds about the Workers subscription and removes Vercel. It does not materially change the AWS bill. A later R2 move reduces S3 egress if previews are hot. A DocumentDB-to-D1 rewrite is the only step that would remove the largest database line, and it is not this migration.

## What not to do in the first PR that implements this

- Do not point `BOARD_API_URL` at a Worker that then calls DocumentDB.
- Do not put LDAP or `NEXTAUTH_SECRET` on the Worker.
- Do not replace the MCP gateway URL inside agent install configs until `mcp.boardgentic.com` has been called with a real `clw_` token from Cursor and Claude Code.
- Do not `terraform apply` the legacy root modules. The README already says they are the destroyed stack.
