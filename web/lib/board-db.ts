"use client"

import { toast } from "sonner"

import { endSession, readSession } from "@/lib/board-auth"
import { refusedReason } from "@/lib/session-expiry"
import { boardContextHeaders } from "@/lib/team-choice"
import { mergeBoardRecords, ticketFromApi } from "@/lib/board-merge"
import { fieldDefsOf } from "@/lib/table-fields"
import { rememberPictures } from "@/lib/pictures"
import type { ApprovalMode } from "@/shared/names"
import type { Agent, Category, Comment, Event, Project, ProjectRole, Ticket } from "@/lib/types"

export type BoardRecords = {
  projects: Project[]
  tickets: Ticket[]
  comments: Comment[]
  events: Event[]
  agents: Agent[]
}

const EMPTY: BoardRecords = { projects: [], tickets: [], comments: [], events: [], agents: [] }

function authHeaders(extra?: HeadersInit): HeadersInit {
  const session = readSession()
  return {
    ...(extra ?? {}),
    ...boardContextHeaders(),
    ...(session?.secret ? { authorization: `Bearer ${session.secret}` } : {}),
  }
}

export async function loadBoard(): Promise<BoardRecords> {
  // DocDB is VPC-only — unsigned visitors get an empty board until login.
  if (!readSession()?.secret) return EMPTY
  const response = await fetch("/api/board", { cache: "no-store", headers: authHeaders() })
  const body = (await response.json()) as BoardRecords & {
    users?: unknown
    error?: { code?: string; message?: string }
  }
  if (!response.ok) {
    // The board no longer accepts this sign-in: sign out and say why, instead of failing quietly.
    const reason = refusedReason(response.status, body.error?.code)
    if (reason) endSession(reason)
    throw new Error(body.error?.message ?? "Could not load the board")
  }
  rememberPictures(body.users)
  // Normalize API shapes (columns → categories, project_key, actor names).
  return mergeBoardRecords(
    {
      projects: body.projects ?? [],
      tickets: body.tickets ?? [],
      comments: body.comments ?? [],
      events: body.events ?? [],
      agents: body.agents ?? [],
    },
    null,
    { users: body.users, agents: body.agents },
  )
}

async function save(kind: string, document: object) {
  const response = await fetch("/api/board", {
    method: "POST",
    headers: authHeaders({ "content-type": "application/json" }),
    body: JSON.stringify({ kind, [kind]: document }),
  })
  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as { error?: { message?: string } } | null
    throw new Error(body?.error?.message ?? "Could not save to the database")
  }
}

function report(error: unknown) {
  toast.error("Couldn't save to the database", {
    description: error instanceof Error ? error.message : undefined,
  })
}

export function saveProject(project: Project) {
  void save("project", project).catch(report)
}

export function removeProject(key: string) {
  return fetch("/api/board", {
    method: "POST",
    headers: authHeaders({ "content-type": "application/json" }),
    body: JSON.stringify({ kind: "deleteProject", key }),
  })
    .then(async (response) => {
      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as { error?: { message?: string } } | null
        throw new Error(body?.error?.message ?? "Could not delete the project")
      }
    })
    .catch(report)
}

// Throws with the board's message (e.g. "Only this team's managers or an org admin can do that").
export async function saveProjectTeam(key: string, team: string) {
  const response = await fetch("/api/board", {
    method: "POST",
    headers: authHeaders({ "content-type": "application/json" }),
    body: JSON.stringify({ kind: "projectTeam", key, team }),
  }).catch(() => null)
  if (!response) throw new Error("Couldn't reach the board. Check your connection and try again.")
  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as { error?: { message?: string } } | null
    throw new Error(body?.error?.message ?? "Could not move the project")
  }
}

export async function saveProjectArchived(key: string, archived: boolean) {
  const response = await fetch("/api/board", {
    method: "POST",
    headers: authHeaders({ "content-type": "application/json" }),
    body: JSON.stringify({ kind: "projectArchived", key, archived }),
  }).catch(() => null)
  if (!response) throw new Error("Couldn't reach the board. Check your connection and try again.")
  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as { error?: { message?: string } } | null
    throw new Error(body?.error?.message ?? "Could not save the project")
  }
}

async function boardCall<T>(payload: object, fallback: string): Promise<T> {
  const response = await fetch("/api/board", {
    method: "POST",
    headers: authHeaders({ "content-type": "application/json" }),
    body: JSON.stringify(payload),
  }).catch(() => null)
  if (!response) throw new Error("Couldn't reach the board. Check your connection and try again.")
  const body = (await response.json().catch(() => null)) as (T & { error?: { message?: string } }) | null
  if (!response.ok) throw new Error(body?.error?.message ?? fallback)
  return body as T
}

// The whole list in order; fields without an id are new. Returns the list as the board stored it.
export async function saveProjectFields(key: string, fields: { id?: string; name: string; type: string; options?: string[] }[]) {
  const saved = await boardCall<{ field_defs?: unknown }>({ kind: "projectFields", key, fields }, "Could not save the fields")
  return fieldDefsOf({ field_defs: saved.field_defs })
}

// Values by field id; "" clears one.
export async function saveTicketFields(key: string, values: Record<string, string>) {
  await boardCall<object>({ kind: "ticketFields", key, fields: values }, "Could not save the field")
}

export async function saveProjectColumns(key: string, categories: Category[], moveTicketsTo?: string) {
  const response = await fetch("/api/board", {
    method: "POST",
    headers: authHeaders({ "content-type": "application/json" }),
    body: JSON.stringify({
      kind: "projectColumns",
      key,
      columns: categories.map(({ slug, name, color }) => ({ slug, name, color })),
      ...(moveTicketsTo ? { moveTicketsTo } : {}),
    }),
  }).catch(() => null)
  if (!response) throw new Error("Couldn't reach the board. Check your connection and try again.")
  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as { error?: { message?: string } } | null
    throw new Error(body?.error?.message ?? "Could not save the columns")
  }
}

// One board call that answers with a ticket. Throws with the board's message.
async function ticketCall(payload: object, fallback: string): Promise<Ticket> {
  const response = await fetch("/api/board", {
    method: "POST",
    headers: authHeaders({ "content-type": "application/json" }),
    body: JSON.stringify(payload),
  }).catch(() => null)
  if (!response) throw new Error("Couldn't reach the board. Check your connection and try again.")
  const body = (await response.json().catch(() => null)) as { error?: { message?: string } } | null
  if (!response.ok) throw new Error(body?.error?.message ?? fallback)
  const ticket = ticketFromApi(body)
  if (!ticket) throw new Error(fallback)
  return ticket
}

export function approveTicketRecord(key: string) {
  return ticketCall({ kind: "approve", key }, "Could not approve the ticket")
}

export function sendBackTicketRecord(key: string, reason: string) {
  return ticketCall({ kind: "sendBack", key, ...(reason ? { reason } : {}) }, "Could not send the ticket back")
}

/** A move, answered with the ticket as the board kept it (a close may be held for approval). */
export function saveTicketStatus(ticket: Ticket) {
  return ticketCall({ kind: "ticket", ticket: ticketPayload(ticket) }, "Could not save to the database")
}

export async function saveProjectName(key: string, name: string) {
  const response = await fetch("/api/board", {
    method: "POST",
    headers: authHeaders({ "content-type": "application/json" }),
    body: JSON.stringify({ kind: "projectName", key, name }),
  }).catch(() => null)
  if (!response) throw new Error("Couldn't reach the board. Check your connection and try again.")
  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as { error?: { message?: string } } | null
    throw new Error(body?.error?.message ?? "Could not rename the project")
  }
}

// Who a project is shared with (NSB-135). principal is "user:<id>" or "team:<id>".
export type ProjectScope = "team" | "private" | "open"
export type ProjectGrant = { principal: string; role: ProjectRole }
export type ProjectAccess = { key: string; scope: ProjectScope; grants: ProjectGrant[]; role: ProjectRole; team_id: string | null; team_name: string }

async function accessCall(key: string, init?: { method: "PUT"; body: unknown }): Promise<ProjectAccess> {
  const response = await fetch(`/api/projects/${encodeURIComponent(key)}/access`, {
    method: init?.method ?? "GET",
    cache: "no-store",
    headers: authHeaders(init ? { "content-type": "application/json" } : undefined),
    ...(init ? { body: JSON.stringify(init.body) } : {}),
  }).catch(() => null)
  if (!response) throw new Error("Couldn't reach the board. Check your connection and try again.")
  const body = (await response.json().catch(() => null)) as (ProjectAccess & { error?: { message?: string } }) | null
  if (!response.ok || !body) throw new Error(body?.error?.message ?? "Couldn't load who this project is shared with")
  return body
}

export const loadProjectAccess = (key: string) => accessCall(key)
export const saveProjectAccess = (key: string, access: { scope: ProjectScope; grants: ProjectGrant[] }) => accessCall(key, { method: "PUT", body: access })

export async function saveProjectApproval(key: string, approval: ApprovalMode) {
  const response = await fetch("/api/board", {
    method: "POST",
    headers: authHeaders({ "content-type": "application/json" }),
    body: JSON.stringify({ kind: "projectApproval", key, approval }),
  }).catch(() => null)
  if (!response) throw new Error("Couldn't reach the board. Check your connection and try again.")
  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as { error?: { message?: string } } | null
    throw new Error(body?.error?.message ?? "Could not save the approval setting")
  }
}

export async function removeTicketRecord(key: string) {
  const response = await fetch("/api/board", {
    method: "POST",
    headers: authHeaders({ "content-type": "application/json" }),
    body: JSON.stringify({ kind: "deleteTicket", key }),
  })
  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as { error?: { message?: string } } | null
    throw new Error(body?.error?.message ?? "Could not delete the ticket")
  }
}

function ticketPayload(ticket: Ticket) {
  const record = { ...ticket } as Ticket & Record<string, unknown>
  delete record.needs_approval
  delete record.approved_by
  delete record.approved_at
  delete record.approval_request
  return record
}

export function saveTicket(ticket: Ticket) {
  void save("ticket", ticketPayload(ticket)).catch(report)
}

// Description edits report their own single error after typing settles.
export function saveTicketQuiet(ticket: Ticket): Promise<void> {
  return save("ticket", ticketPayload(ticket))
}

export function saveComment(comment: Comment) {
  void save("comment", comment).catch(report)
}

export function saveEvent(event: Event) {
  void save("event", event).catch(report)
}

export function saveAgent(agent: Agent) {
  void save("agent", agent).catch(report)
}

export { EMPTY }
