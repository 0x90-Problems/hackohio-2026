# Domain names for boardgentic.com

One zone, `boardgentic.com`. Cloudflare is authoritative DNS. Hostnames say **which service** and **which environment**. Paths say **which version of the API**. Team or tenant names, if they ever become hostnames, sit under a dedicated suffix so they cannot collide with `api` or `app`.

The product still answers to NutShell in code (`web/lib/brand.ts` exports `PRODUCT_NAME = "NutShell"`, the Worker in `web/wrangler.jsonc` is named `nutshell`). New names below are the target. Renaming the Worker is a deploy-time change, not a DNS trick.

## Environments

| Environment | Suffix | Who can open it |
| --- | --- | --- |
| Production | no extra label | Humans through Access, then the product session. Agents with bearers on `mcp` and `api`. |
| Staging | `staging` | Same shape as production, separate Worker, separate AWS stage (`nutshell-staging-*` tables). |
| Preview | `preview` | One hostname per pull request. Cloudflare Access service token or the same identity provider. Short TTL. Deleted when the PR closes. |
| Local | `localhost` | Unchanged. `compose.yaml` binds LLDAP to `127.0.0.1`. |

Do not encode the environment only in a path (`/staging`). Cookies and WebSockets are easier to reason about when the origin changes.

## Service hostnames

Production:

| Hostname | Serves | Notes |
| --- | --- | --- |
| `boardgentic.com` | Marketing or a redirect to `app` | Apex stays a simple site. Do not run the Next Worker on the apex until the marketing page has a home. |
| `www.boardgentic.com` | Redirect to the apex | |
| `app.boardgentic.com` | Next.js Worker `boardgentic-web-prod` | The board, files UI, chat UI, whiteboards, in-app docs. |
| `api.boardgentic.com` | Reverse proxy to the board HTTP API | Unversioned paths keep working. New clients use `/v1`. |
| `mcp.boardgentic.com` | Reverse proxy to the MCP gateway | Path `/mcp`. Not behind an interactive Access login. Bearer only. |
| `files.boardgentic.com` | Reverse proxy to the files API | Optional in phase 5. The web app can keep proxying `/api/fs` on `app` so the browser stays same-origin. |
| `chat.boardgentic.com` | WebSocket and HTTP for workspace chat | Proxies today's API Gateway socket. |
| `live.boardgentic.com` | WebSocket for documents and whiteboards | One host for both live protocols, paths `/docs/v1` and `/wb/v1`, so the CSP `connect-src` lists one extra origin. |
| `docs.boardgentic.com` | Static product documentation (this MkDocs site and `site-docs`) | Pages project `boardgentic-docs`. This is **not** the in-product docs editor. |
| `auth.boardgentic.com` | Reserved | Unused while login stays on the board API. Do not point it at LLDAP's admin UI. |

Staging repeats the left-most label: `app.staging.boardgentic.com`, `api.staging.boardgentic.com`, `mcp.staging.boardgentic.com`, `docs.staging.boardgentic.com`.

The browser's Content-Security-Policy in `web/next.config.ts` must list these hosts in the same change that starts using them. Today it allows `'self'`, two S3 hosts, and `wss://*.execute-api.us-east-1.amazonaws.com`.

## Preview and pull requests

Pattern:

```text
pr-<number>.preview.boardgentic.com
```

Example: `pr-184.preview.boardgentic.com`.

- Wildcard DNS: `*.preview.boardgentic.com` proxied to Cloudflare.
- Worker version or a dispatch namespace routes on the hostname.
- `preview_urls` in `web/wrangler.jsonc` is `false` today, which avoids raw `*.workers.dev` links. Keep workers.dev off the public internet. Previews use the wildcard above, behind Access.
- Preview builds get staging-like secrets, or a read-only token to production, decided per secret. They must not receive `LOCAL_LOGIN_PASSWORD_HASH` or production DocumentDB credentials. The web preview only needs the public API origins.
- Vercel preview URLs (`*.vercel.app`) go away when the Vercel project is removed. Update `allowedDevOrigins` only for ngrok. It is a dev setting (`web/next.config.ts`), not a preview hostname.

## Worker and resource names

Lowercase, hyphenated, environment last.

| Kind | Pattern | Example |
| --- | --- | --- |
| Worker script | `boardgentic-<service>-<env>` | `boardgentic-web-prod`, `boardgentic-web-staging` |
| Worker version / preview | `boardgentic-web-pr-<number>` | `boardgentic-web-pr-184` |
| Pages project | `boardgentic-docs-<env>` | `boardgentic-docs-prod` |
| R2 bucket | `boardgentic-<purpose>-<env>` | `boardgentic-docs-assets-prod` |
| D1 database | `boardgentic-<purpose>-<env>` | `boardgentic-docs-prod` |
| KV namespace | `boardgentic-<purpose>-<env>` | `boardgentic-flags-prod` |
| Queue | `boardgentic-<purpose>-<env>` | `boardgentic-docs-index-prod` |
| Durable Object class | PascalCase in code, script name as above | `DocRoom` inside `boardgentic-docs-live-prod` |
| Access application | Same as the hostname | `app.boardgentic.com` |
| Terraform stack | `infra/cloudflare/<env>` | state key `cloudflare/prod` |

The current Worker name `nutshell` (`web/wrangler.jsonc`) should be replaced at cutover, not aliased forever. Keep the old script deployed and unwired until rollback is no longer required.

AWS names stay `nutshell-prod-*` until a separate rename. Mixing `boardgentic-` on Cloudflare and `nutshell-` on AWS is expected during the transition. Document the mapping in Terraform outputs. Do not rename DynamoDB tables as part of the DNS change.

## Team and tenant subdomains

The product already has organizations and teams (`shared/names.ts`, `x-nutshell-team`, `x-nutshell-org`). Those are **headers and rows**, and they should stay that way for the first production domain.

Optional later, if a customer must have their own origin:

- Suffix only: `<slug>.teams.boardgentic.com`.
- Never `<slug>.boardgentic.com` at the zone root. `api`, `app`, `mcp`, `docs`, `staging`, and `preview` would become claimable tenant names.
- Cloudflare for SaaS (custom hostnames) when a customer brings `board.customer.com`. Fallback origin `saas.boardgentic.com`. Wildcard certificate on `*.teams.boardgentic.com` for the hosted flavor.
- The Worker reads the hostname, maps it to an org id, and still checks membership. The hostname is not the authorization decision. A stolen link to another tenant's host must fail the bearer check.
- Cookies: `__Host-` prefix, `Domain` unset, so a cookie from `acme.teams.boardgentic.com` is not sent to `app.boardgentic.com`.

Until that product exists, do not create the wildcard.

## API versioning

What the code does today:

| API | Version in the path | Example |
| --- | --- | --- |
| Board REST | none | `GET /tickets`, `POST /auth/login` |
| Files | none on `/fs` | proxied as `/api/fs/...` |
| Chat | `/chat/v1/` | `web/lib/chat-api.ts` |
| Documents | `/docs/v1/` | `docsOrigin()` in `web/lib/board-proxy.ts` |
| Whiteboards | `/wb/v1/` | `whiteboardOrigin()` |

Target:

- Public board and files APIs gain `/v1` without removing the unversioned paths. The unversioned path is an alias of `v1` until a client audit says otherwise.
- A breaking change ships `/v2` on the same host. Old paths stay for the token lifetime window (org expiry is 1 to 168 hours, default 24, in `shared/names.ts`).
- MCP stays a single path, `https://mcp.boardgentic.com/mcp`. MCP has its own protocol version inside JSON-RPC. Do not put `/v1` in that path. Tool changes are additive, matching how `MCP_TOOLS` in `shared/names.ts` grows.
- In-product documentation API, when built: `https://api.boardgentic.com/v1/docs/...`. See [In-product documentation](docs-feature.md).
- Web app routes (`/projects`, `/files`, `/docs/[id]`) are UI routes on `app.boardgentic.com`. They are not the versioned API.

Headers that must keep working across the rename:

- `Authorization: Bearer`
- `x-nutshell-team` and `x-nutshell-org` (`ORG_HEADERS` in `shared/names.ts`)
- `x-fs-rev` and `Idempotency-Key` (`web/lib/board-proxy.ts`)

New public docs can spell those headers as `x-boardgentic-team` only after the API accepts both. Do not switch the web app to a new header in the same change as the DNS cutover.

## Cookie and CORS

- Product session cookie, if one is introduced to replace `localStorage`, is host-only on `app.boardgentic.com`.
- `nutshell_files` stays path-scoped (`web/lib/file-view.ts`). Rename the cookie when the product name changes, and accept the old name for one release.
- CORS on `api.boardgentic.com` allows `https://app.boardgentic.com` and `https://*.preview.boardgentic.com`. It does not allow `*`.
- `mcp.boardgentic.com` does not use browser CORS. Agents are not browsers.
