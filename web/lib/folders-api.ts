"use client"

import { readSession } from "@/lib/board-auth"
import { forgetUpload, isFinalRefusal, pendingUploads, rememberUpload, type Settled, settlePending } from "@/lib/pending-uploads"
import { teamFetch } from "@/lib/team-choice"
import type { Actor } from "@/lib/types"

// Client for the folders API (proxied at /api/fs/*). Field names match the
// files service: docs/f1-folders-plan.md in Buc2AgentTerraform.

export const ROOT = "root"

export type Folder = {
  id: string
  type: "folder" | "file" | "note" | "whiteboard"
  current_version?: number
  size?: number
  content_type?: string
  parent_id: string | null
  name: string
  rev: number
  acl_mode?: "inherit" | "restricted"
  // Folders only: who it's for. inherit = the same as the folder it's in.
  scope?: FolderScope
  created_by?: Actor
  created_at?: string
  updated_at?: string
  deleted_at?: string
  deleted_by?: Actor
  role?: "viewer" | "editor" | "manager"
}

export type Version = {
  version: number
  size?: number
  content_type?: string
  created_by?: Actor
  created_at?: string
  reason?: string | null
  restored_from?: number
  body?: string
}

// What this viewer may know of a file attached in chat. Off limits, trashed and missing all
// come back the same: only the id, the version asked for and available: false.
export type ResolvedFile = {
  file_id: string
  version?: number | null
  available: boolean
  name?: string
  type?: Folder["type"]
  content_type?: string
  size?: number
  current_version?: number
}

export type UploadState = { status: "waiting_for_upload" | "scanning" | "committed"; file?: Folder; version?: number }

export type Workspace = { ws_id: string; team_name: string; teams?: string[]; role: "owner" | "member"; root_id: string }

// Who a folder is for: listed people (private), listed teams plus people (shared), or the whole
// organization (open, view only unless raised). inherit follows the folder it's in.
export type FolderScope = "inherit" | "private" | "shared" | "open"
export type Role = NonNullable<Folder["role"]>
// user:<id>, team:<team id> or org:<org id>
export type Grant = { principal: string; role: Role }
export type FolderAccess = {
  id: string
  rev?: number
  role?: Role
  scope: FolderScope | "team"
  grants: (Grant & { granted_by?: Actor; granted_at?: string })[]
  // What applies here: this folder's scope, the nearest one above it, or "team" (the owning
  // team's default).
  effective_scope: FolderScope | "team"
  effective_from?: Crumb
  team_name?: string
}
// A folder another team shared with you, your team or the whole organization.
export type SharedFolder = Folder & { ws_id: string; team_name?: string; section: "shared" | "organization" }

// Another team's workspace this page is working in (a folder shared from there). Every call
// names it, and the files API allows only what was shared. Null is your own team's folders.
let viewWorkspace: string | null = null

export function setFoldersWorkspace(ws: string | null) {
  viewWorkspace = ws && /^ws_[A-Za-z0-9_-]{1,64}$/.test(ws) ? ws : null
}

/** The workspace set by setFoldersWorkspace, or null for your own team's. */
export function foldersWorkspace(): string | null {
  return viewWorkspace
}

/** A document's address, in the workspace this page is working in. */
export function docHref(id: string) {
  return `/docs/${encodeURIComponent(id)}${wsQuery(viewWorkspace)}`
}

/** The query that keeps a page in another team's workspace: "?ws=..." or "". */
export function wsQuery(ws: string | null | undefined, join: "?" | "&" = "?") {
  return ws ? `${join}ws=${encodeURIComponent(ws)}` : ""
}

/** A folder's address in Folders, in its team's workspace. */
export function folderHref(folderId: string, ws?: string | null) {
  if (folderId === ROOT && !ws) return "/files"
  const search = new URLSearchParams()
  if (folderId !== ROOT) search.set("folder", folderId)
  if (ws) search.set("ws", ws)
  return `/files?${search.toString()}`
}
export type Crumb = { id: string; name: string }

export class FoldersError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status: number
  ) {
    super(message)
    this.name = "FoldersError"
  }
}

async function call<T>(path: string, init: { method?: string; body?: unknown; rev?: number } = {}): Promise<T> {
  const session = readSession()
  const headers: Record<string, string> = { accept: "application/json" }
  if (session?.secret) headers.authorization = `Bearer ${session.secret}`
  if (init.body !== undefined) headers["content-type"] = "application/json"
  // Not If-Match: Vercel's edge evaluates If-Match against its own response and
  // answers 412 before the request reaches the files API. The proxy converts it.
  if (init.rev !== undefined) headers["x-fs-rev"] = String(init.rev)
  if (viewWorkspace) headers["x-nutshell-workspace"] = viewWorkspace
  let response: Response
  try {
    response = await teamFetch(`/api/fs/${path}`, {
      method: init.method ?? "GET",
      headers,
      cache: "no-store",
      ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
    })
  } catch {
    throw new FoldersError("network", "Couldn't reach folders. Check your connection.", 0)
  }
  const body = (await response.json().catch(() => null)) as (T & { error?: string; message?: string }) | null
  if (!response.ok) {
    throw new FoldersError(body?.error ?? "error", body?.message ?? `Folders returned ${response.status}`, response.status)
  }
  return body as T
}

const seg = (id: string) => encodeURIComponent(id || ROOT)
// Files and notes have their own routes for the same tree operations.
const base = (node: Folder) => `${node.type === "folder" ? "folders" : "files"}/${seg(node.id)}`

// Uploads this tab is waiting on. Leaving mid-scan still works, but the file only appears later.
const inThisTab = new Set<string>()

function warnBeforeLeaving(event: BeforeUnloadEvent) {
  event.preventDefault()
}

export const foldersApi = {
  async enabled(): Promise<boolean> {
    try {
      const health = await call<{ enabled?: boolean }>("health")
      return Boolean(health.enabled)
    } catch {
      return false
    }
  },
  workspace: () => call<Workspace>("workspace"),
  children: (id: string, cursor?: string | null) =>
    call<{ parent_id: string; role: Folder["role"]; items: Folder[]; next_cursor: string | null }>(
      `folders/${seg(id)}/children${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ""}`
    ),
  path: (id: string) => call<{ items: Crumb[] }>(`folders/${seg(id)}/path`),
  create: (parentId: string, name: string) => call<Folder>("folders", { method: "POST", body: { parent_id: parentId, name } }),
  // A folder that's private, shared or open from the start. People only; the creator manages it.
  createScoped: (parentId: string, name: string, scope: FolderScope, grants: Grant[]) =>
    call<Folder>("folders", { method: "POST", body: { parent_id: parentId, name, scope, grants } }),
  access: (id: string) => call<FolderAccess>(`folders/${seg(id)}/acl`),
  // Replaces who the folder is for and its whole list of grants.
  setAccess: (folder: { id: string; rev: number }, scope: FolderScope, grants: Grant[]) =>
    call<Folder>(`folders/${seg(folder.id)}/acl`, { method: "PUT", body: { scope, grants, replace: true }, rev: folder.rev }),
  shared: () => call<{ items: SharedFolder[] }>("shared"),
  rename: (node: Folder, name: string) => call<Folder>(base(node), { method: "PATCH", body: { name }, rev: node.rev }),
  move: (node: Folder, parentId: string) => call<Folder>(base(node), { method: "PATCH", body: { parent_id: parentId }, rev: node.rev }),
  trash: (node: Folder) => call<Folder>(base(node), { method: "DELETE", rev: node.rev }),
  restore: (node: Folder) => call<Folder>(`${base(node)}/restore`, { method: "POST", body: {} }),
  listTrash: () => call<{ items: Folder[] }>("trash"),

  // Files and notes
  resolveFiles: (items: { file_id: string; version: number }[]) => call<{ items: ResolvedFile[] }>("files/resolve", { method: "POST", body: { items } }),
  versions: (id: string) => call<{ items: Version[] }>(`files/${seg(id)}/versions`),
  link: (id: string, version?: number, inline = false) =>
    call<{ url: string; version: number; inline?: boolean }>(
      `files/${seg(id)}${version ? `/versions/${version}` : ""}/link${inline ? "?inline=1" : ""}`
    ),
  content: (id: string, version?: number) =>
    call<{ text: string; truncated: boolean; content_type?: string; version: number }>(
      `files/${seg(id)}/content${version ? `?version=${version}` : ""}`
    ),
  diff: (id: string, from: number, to?: number) =>
    call<{ diff: string; changed: boolean; truncated: boolean; from: number; to: number }>(
      `files/${seg(id)}/diff?from=${from}${to ? `&to=${to}` : ""}`
    ),
  // With a type and no query, lists everything of that type, most recently changed first.
  search: (query: string, type?: Folder["type"]) =>
    call<{ items: (Folder & { path?: string[] })[] }>(`search?q=${encodeURIComponent(query)}${type ? `&type=${type}` : ""}`),
  fileLinks: (id: string) => call<{ items: { target: string }[] }>(`files/${seg(id)}/links`),
  linkTicket: (id: string, key: string) => call<unknown>(`files/${seg(id)}/links`, { method: "POST", body: { target: `ticket:${key}` } }),
  unlinkTicket: (id: string, key: string) =>
    call<unknown>(`files/${seg(id)}/links?target=${encodeURIComponent(`ticket:${key}`)}`, { method: "DELETE" }),
  ticketFiles: (key: string) => call<{ items: Folder[] }>(`links?target=${encodeURIComponent(`ticket:${key}`)}`),
  // A file, note or board with the caller's role on it (readNote's copy has no role).
  node: (id: string) => call<Folder>(`files/${seg(id)}`),
  backlinks: (id: string) => call<{ items: Folder[] }>(`files/${seg(id)}/backlinks`),
  readNote: (id: string, version?: number) =>
    call<Version & { note: Folder }>(`files/${seg(id)}/versions/${version ?? 0}`),
  createBoard: (parentId: string, name: string) => call<Folder>("boards", { method: "POST", body: { parent_id: parentId, name } }),
  createNote: (parentId: string, name: string, body: string) =>
    call<Folder>("notes", { method: "POST", body: { parent_id: parentId, name, body } }),
  updateNote: (note: Folder, body: string, reason?: string) =>
    call<Folder>(`notes/${seg(note.id)}`, { method: "PUT", body: { base_version: note.current_version, body, ...(reason ? { reason } : {}) } }),
  restoreVersion: (node: Folder, version: number) =>
    call<Folder>(`files/${seg(node.id)}/restore-version`, { method: "POST", body: { version, base_version: node.current_version } }),

  /**
   * Upload a new file (parentId) or a new version (node). Bytes go straight to S3
   * with a presigned PUT; the file only appears once the security scan is clean. Pass
   * temporary when the file is only wanted by this tab, such as a whiteboard image: it
   * isn't worth adding later if the tab has gone.
   */
  async upload(
    file: File,
    target: { parentId: string } | { node: Folder },
    onStatus?: (status: string) => void,
    options?: { temporary?: boolean }
  ): Promise<UploadState> {
    const started = await call<{ upload_id: string; upload_url: string; headers: Record<string, string> }>("uploads", {
      method: "POST",
      body: {
        name: file.name,
        content_type: file.type,
        size_bytes: file.size,
        ...("node" in target ? { file_id: target.node.id, base_version: target.node.current_version } : { parent_id: target.parentId }),
      },
    })
    onStatus?.("Uploading")
    // Only this tab can send the bytes, so leaving now loses the file. After this the server can finish it.
    inThisTab.add(started.upload_id)
    window.addEventListener("beforeunload", warnBeforeLeaving)
    try {
      const put = await fetch(started.upload_url, { method: "PUT", headers: started.headers, body: file }).catch(() => null)
      if (!put?.ok) throw new FoldersError("upload_failed", "The upload didn't go through. Try again.", put?.status ?? 0)
      onStatus?.("Scanning")
      if (!options?.temporary) rememberUpload(started.upload_id, file.name)
      for (let attempt = 0; attempt < 60; attempt += 1) {
        const state = await call<UploadState>(`uploads/${seg(started.upload_id)}`)
        if (state.status === "committed") {
          forgetUpload(started.upload_id)
          return state
        }
        await new Promise((resolve) => setTimeout(resolve, attempt < 10 ? 1000 : 3000))
      }
    } catch (error) {
      if (error instanceof FoldersError && isFinalRefusal(error.status)) forgetUpload(started.upload_id)
      throw error
    } finally {
      inThisTab.delete(started.upload_id)
      if (inThisTab.size === 0) window.removeEventListener("beforeunload", warnBeforeLeaving)
    }
    throw new FoldersError("scan_timeout", "The security scan is taking longer than usual. It'll appear the next time you open Folders.", 0)
  },

  /** Finish uploads this browser sent but stopped waiting for, such as when a tab was closed mid-scan. */
  async resumeUploads(onSettled: (item: Settled) => void) {
    const ask = async (uploadId: string) => {
      const state = await call<UploadState>(`uploads/${seg(uploadId)}`)
      return state.status === "committed" ? ("added" as const) : ("pending" as const)
    }
    // A 404 may only mean the upload went to another team than the one open now, so it isn't final here.
    const statusOf = (error: unknown) =>
      error instanceof FoldersError && error.status !== 404 ? { status: error.status, message: error.message } : { status: 0, message: "" }
    for (let attempt = 0; attempt < 12; attempt += 1) {
      if (attempt > 0) await new Promise((resolve) => setTimeout(resolve, 5000))
      const list = pendingUploads().filter((item) => !inThisTab.has(item.upload_id))
      if (list.length === 0) return
      const { settled } = await settlePending(list, ask, statusOf)
      for (const item of settled) {
        forgetUpload(item.upload.upload_id)
        onSettled(item)
      }
    }
  },
}
