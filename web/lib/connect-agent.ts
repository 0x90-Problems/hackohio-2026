import { rememberPictures } from "@/lib/pictures"
import { AGENT_CONNECTION, type AgentConnection, type Scope } from "@/shared/names"
import { readAgentUsage, type AgentUsage } from "@/lib/agent-usage"
import { clearSession, readSession } from "@/lib/board-auth"
import { boardContextHeaders } from "@/lib/team-choice"
import { parseCleanup, parseDeletedAgent, type AgentCleanup, type DeletedAgent } from "@/lib/delete-agent"
import { mcpLinksFromApi, type McpInstallLinks } from "@/lib/mcp-install"
import type { Agent } from "@/lib/types"

export type ConnectedAgent = {
  agent: Agent
  secret: string
  install: McpInstallLinks
  live: boolean
}

export class ConnectAgentError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "ConnectAgentError"
  }
}

export async function connectAgent(input: {
  name: string
  ownerId: string
  username: string
  scopes: Scope[]
  connection?: AgentConnection
}): Promise<ConnectedAgent> {
  const connection = input.connection ?? AGENT_CONNECTION.MCP
  const session = readSession()
  if (!session) throw new ConnectAgentError("Sign in before connecting an agent")
  return requestLiveAgent(session.secret, { ...input, connection })
}

async function requestLiveAgent(
  secret: string,
  input: {
    name: string
    ownerId: string
    scopes: Scope[]
    connection: AgentConnection
  }
): Promise<ConnectedAgent> {
  let response: Response
  try {
    response = await fetch("/api/agents", {
      method: "POST",
      headers: {
        accept: "application/json",
        ...boardContextHeaders(),
        authorization: `Bearer ${secret}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        name: input.name,
        scopes: input.scopes,
        connection: input.connection,
      }),
    })
  } catch {
    throw new ConnectAgentError("The board API could not be reached")
  }
  if (response.status === 503) throw new ConnectAgentError("The board API is not configured")
  if (response.status === 404) throw new ConnectAgentError("The board API cannot connect agents yet")
  if (!response.ok) throw new ConnectAgentError(staleSession(await errorMessage(response)))
  let parsed: unknown
  try {
    parsed = await response.json()
  } catch {
    throw new ConnectAgentError("The board API returned an unexpected response")
  }
  const connected = parseConnected(parsed, input)
  if (!connected) throw new ConnectAgentError("The board API returned an unexpected response")
  return connected
}

function parseConnected(
  value: unknown,
  input: { ownerId: string; scopes: Scope[]; connection: AgentConnection }
): ConnectedAgent | null {
  if (value === null || typeof value !== "object") return null
  const body = value as {
    secret?: unknown
    agent?: Partial<Agent>
    mcp?: { json?: unknown; cursor_url?: unknown; claude_command?: unknown }
  }
  if (typeof body.secret !== "string" || body.secret.length === 0 || !body.mcp) return null
  if (
    typeof body.mcp.json !== "string" ||
    typeof body.mcp.cursor_url !== "string" ||
    typeof body.mcp.claude_command !== "string"
  ) {
    return null
  }
  const agent = body.agent
  if (!agent || typeof agent._id !== "string" || typeof agent.name !== "string") return null
  return {
    live: true,
    secret: body.secret,
    install: mcpLinksFromApi({
      json: body.mcp.json,
      cursor_url: body.mcp.cursor_url,
      claude_command: body.mcp.claude_command,
    }),
    agent: {
      _id: agent._id,
      name: agent.name,
      owner_id: typeof agent.owner_id === "string" ? agent.owner_id : input.ownerId,
      connection: agent.connection === AGENT_CONNECTION.API_KEY ? AGENT_CONNECTION.API_KEY : input.connection,
      scopes: input.scopes,
      revoked: agent.revoked === true,
    },
  }
}

/** A person in the board's directory. team/teams are their teams in the current organization. */
export type BoardPerson = { _id: string; name: string; team?: string; teams?: string[] }

export async function listBoardUsers(): Promise<BoardPerson[]> {
  const session = readSession()
  if (!session) return []
  const response = await fetch("/api/users", {
    headers: { accept: "application/json", ...boardContextHeaders(), authorization: `Bearer ${session.secret}` },
  })
  if (!response.ok) return []
  const body = (await response.json()) as unknown
  if (!Array.isArray(body)) return []
  rememberPictures(body)
  return body.flatMap((item) => {
    if (item === null || typeof item !== "object") return []
    const user = item as { _id?: unknown; name?: unknown; team?: unknown; teams?: unknown }
    if (typeof user._id !== "string" || typeof user.name !== "string" || !user.name) return []
    const teams = Array.isArray(user.teams) ? user.teams.filter((team): team is string => typeof team === "string" && team !== "") : undefined
    return [{
      _id: user._id,
      name: user.name,
      ...(typeof user.team === "string" ? { team: user.team } : {}),
      ...(teams ? { teams } : {}),
    }]
  })
}

/** A GET /agents row: the agent plus usage derived from its tokens. */
export type LiveAgent = Agent & AgentUsage

export async function listBoardAgents(): Promise<LiveAgent[]> {
  const session = readSession()
  if (!session) throw new ConnectAgentError("Sign in before loading agents")
  const response = await fetch("/api/agents", {
    headers: { accept: "application/json", ...boardContextHeaders(), authorization: `Bearer ${session.secret}` },
  })
  if (!response.ok) throw new ConnectAgentError(staleSession(await errorMessage(response)))
  const body = (await response.json()) as unknown
  if (!Array.isArray(body)) throw new ConnectAgentError("The board API returned an unexpected response")
  return body.flatMap((item) => {
    if (item === null || typeof item !== "object") return []
    const agent = item as Partial<Agent>
    if (typeof agent._id !== "string" || typeof agent.name !== "string" || typeof agent.owner_id !== "string") return []
    if (!Array.isArray(agent.scopes)) return []
    return [{
      _id: agent._id,
      name: agent.name,
      owner_id: agent.owner_id,
      connection: agent.connection === AGENT_CONNECTION.API_KEY ? AGENT_CONNECTION.API_KEY : AGENT_CONNECTION.MCP,
      scopes: agent.scopes as Agent["scopes"],
      revoked: agent.revoked === true,
      ...readAgentUsage(item),
    }]
  })
}

export async function revokeAgentAccess(agentId: string): Promise<void> {
  const session = readSession()
  if (!session) throw new ConnectAgentError("Sign in before revoking a key")
  const response = await fetch(`/api/agents/${encodeURIComponent(agentId)}/revoke`, {
    method: "POST",
    headers: { accept: "application/json", ...boardContextHeaders(), authorization: `Bearer ${session.secret}` },
  })
  if (!response.ok) throw new ConnectAgentError(staleSession(await errorMessage(response)))
}

export type ReissuedToken = ConnectedAgent & { tokenPrefix: string; expiresAt: Date | null }

/**
 * A new token for your own agent or API key: same name, scopes and history. Reset also stops
 * every old token and brings back a revoked agent; without it, other live tokens keep working.
 */
export async function reissueAgentToken(agent: Agent, reset: boolean): Promise<ReissuedToken> {
  const session = readSession()
  if (!session) throw new ConnectAgentError("Sign in before making a new token")
  let response: Response
  try {
    response = await fetch(`/api/agents/${encodeURIComponent(agent._id)}/reissue`, {
      method: "POST",
      headers: {
        accept: "application/json",
        ...boardContextHeaders(),
        authorization: `Bearer ${session.secret}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ reset }),
    })
  } catch {
    throw new ConnectAgentError("The board API could not be reached")
  }
  if (response.status === 404) {
    const message = await errorMessage(response, "")
    // An older board answers "No route for POST …": reissuing isn't live there yet.
    throw new ConnectAgentError(message.startsWith("No route") ? "The board API can't reissue tokens yet" : "That agent was not found")
  }
  if (response.status === 403) throw new ConnectAgentError("Only its owner can make it a new token")
  if (!response.ok) throw new ConnectAgentError(staleSession(await errorMessage(response, "Couldn't make a new token")))
  const body = (await response.json().catch(() => null)) as { token?: { token_prefix?: unknown; expires_at?: unknown; scopes?: unknown } } | null
  const connected = parseConnected(body, { ownerId: agent.owner_id, scopes: agent.scopes, connection: agent.connection })
  if (!connected) throw new ConnectAgentError("The board API returned an unexpected response")
  const token = body?.token
  const expires = typeof token?.expires_at === "string" ? new Date(token.expires_at) : null
  // The board leaves off any scope the owner has lost since.
  const scopes = Array.isArray(token?.scopes) ? (token.scopes.filter((scope) => typeof scope === "string") as Scope[]) : agent.scopes
  return {
    ...connected,
    agent: { ...connected.agent, scopes },
    tokenPrefix: typeof token?.token_prefix === "string" ? token.token_prefix : "",
    expiresAt: expires && !Number.isNaN(expires.getTime()) ? expires : null,
  }
}

/**
 * Deletes an agent or API key for good (owner or org admin). Its tokens stop working; its
 * history stays. Null means it was already gone, so the caller can drop it from the list.
 */
export async function deleteAgent(agentId: string): Promise<DeletedAgent | null> {
  const session = readSession()
  if (!session) throw new ConnectAgentError("Sign in before deleting")
  const response = await sendDelete(`/api/agents/${encodeURIComponent(agentId)}`, session.secret)
  if (response.status === 404) {
    const message = await errorMessage(response, "")
    // An older board answers "No route for DELETE …": deleting isn't live there yet.
    if (message.startsWith("No route")) throw new ConnectAgentError("The board API can't delete agents yet")
    return null
  }
  if (!response.ok) throw new ConnectAgentError(deleteError(response.status, await errorMessage(response, "Couldn't delete it")))
  return parseDeletedAgent(await response.json().catch(() => null))
}

/** Your own inactive agents and API keys (revoked, or every token revoked or expired). */
export async function cleanupInactiveAgents(dryRun: boolean): Promise<AgentCleanup> {
  const session = readSession()
  if (!session) throw new ConnectAgentError("Sign in before cleaning up")
  const response = await sendDelete(`/api/agents?state=inactive&dry_run=${dryRun ? "true" : "false"}`, session.secret)
  if (response.status === 404) throw new ConnectAgentError("The board API can't clean up agents yet")
  if (!response.ok) throw new ConnectAgentError(deleteError(response.status, await errorMessage(response, "Couldn't clean up")))
  const cleanup = parseCleanup(await response.json().catch(() => null))
  if (!cleanup) throw new ConnectAgentError("The board API returned an unexpected response")
  return cleanup
}

async function sendDelete(path: string, secret: string): Promise<Response> {
  try {
    return await fetch(path, {
      method: "DELETE",
      headers: { accept: "application/json", ...boardContextHeaders(), authorization: `Bearer ${secret}` },
    })
  } catch {
    throw new ConnectAgentError("The board API could not be reached")
  }
}

function deleteError(status: number, message: string): string {
  if (status === 403) return "Only its owner or an org admin can delete it"
  return staleSession(message)
}

function staleSession(message: string): string {
  if (message.includes("Token is not recognized") || message.includes("Token is expired") || message.includes("Token is revoked")) {
    clearSession()
    return "Sign in again. This session is no longer accepted by the board."
  }
  return message
}

async function errorMessage(response: Response, fallback = "Couldn't connect that agent"): Promise<string> {
  try {
    const body = (await response.json()) as { error?: { message?: string } }
    return body.error?.message ?? fallback
  } catch {
    return fallback
  }
}
