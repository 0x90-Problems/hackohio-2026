"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import Link from "next/link"
import { useRouter, useSearchParams } from "next/navigation"
import { toast } from "sonner"

import { ActorBadge } from "@/components/actor-badge"
import {
  ArchiveIcon,
  ArrowRightIcon,
  Building2Icon,
  UserPlusIcon,
  UsersIcon,
  FileIcon,
  FileTextIcon,
  FolderIcon,
  HistoryIcon,
  PenToolIcon,
  PencilIcon,
  PlusIcon,
  Trash2Icon,
} from "@/components/icons"
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "@/components/ui/breadcrumb"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Skeleton } from "@/components/ui/skeleton"
import { timeAgo } from "@/lib/format"
import { cn } from "@/lib/utils"
import { useRecordVisit } from "@/lib/recent"
import {
  type Crumb,
  type Folder,
  FoldersError,
  folderHref,
  foldersApi,
  ROOT,
  setFoldersWorkspace,
  type SharedFolder,
  type Workspace,
  wsQuery,
} from "@/lib/folders-api"
import { NewFolderDialog, ScopeBadge, ShareDialog } from "@/components/files/folder-access"
import { type Action, ActionsButton, RightClickActions } from "@/components/action-menu"
import { FilePanel, NoteDialog, nodeSize } from "@/components/files/file-panels"
import { ExplorerView } from "@/components/files/explorer"
import { canEdit, dropHighlight, SelectBox, type Selection, SelectionBar, useNodeDrag } from "@/components/files/selection"
import { MOVE_CONCURRENCY, moveSummary, rangeIds, settleLimited } from "@/lib/files-move"
import { TeamSwitcher } from "@/components/team-switcher"
import { NoTeamNotice } from "@/components/no-team"
import { isNoTeamError } from "@/lib/no-team"
import { NO_TEAM } from "@/shared/names"
import { Thumbnail } from "@/components/files/thumbnail"
import { FilesSearch } from "@/components/files/files-search"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { useWhiteboardEnabled } from "@/lib/whiteboard-api"
import { useTeamLabel } from "@/lib/use-orgs"

type Dialogs =
  | { kind: "create" }
  | { kind: "note"; node?: Folder }
  | { kind: "board" }
  | { kind: "document" }
  | { kind: "file"; node: Folder }
  | { kind: "rename"; folder: Folder }
  | { kind: "move"; nodes: Folder[] }
  | { kind: "trash"; folder: Folder }
  | { kind: "share"; folder: Folder }
  | null

function explain(error: unknown) {
  if (error instanceof FoldersError) return error.message
  return "Something went wrong. Try again."
}

const MODE_KEY = "nutshell.files.mode"

// The last layout this browser used (a per-viewer convenience; the URL wins).
function storedMode(): string | null {
  try {
    return typeof window === "undefined" ? null : localStorage.getItem(MODE_KEY)
  } catch {
    return null
  }
}

type View =
  | { kind: "off" }
  | { kind: "no_team" }
  | { kind: "error"; message: string }
  | { kind: "ready"; workspace: Workspace; items: Folder[]; role: Folder["role"]; cursor: string | null; crumbs: Crumb[] }

// Fetch everything one view needs. No state here, so the effect can ignore
// a response that arrives after the user has navigated elsewhere.
async function fetchView(folderId: string, showTrash: boolean, ws: string | null): Promise<View> {
  try {
    if (!(await foldersApi.enabled())) return { kind: "off" }
    const workspace = await foldersApi.workspace()
    // The top of another team's workspace isn't open to you: you're here for one shared file.
    if (ws && folderId === ROOT && !showTrash) return { kind: "ready", workspace, items: [], role: undefined, cursor: null, crumbs: [] }
    if (showTrash) {
      const trash = await foldersApi.listTrash()
      return { kind: "ready", workspace, items: trash.items, role: undefined, cursor: null, crumbs: [] }
    }
    const [page, path] = await Promise.all([
      foldersApi.children(folderId),
      folderId === ROOT ? Promise.resolve({ items: [] as Crumb[] }) : foldersApi.path(folderId),
    ])
    return { kind: "ready", workspace, items: page.items, role: page.role, cursor: page.next_cursor, crumbs: path.items }
  } catch (error) {
    // A new signup is on no team: that's a state to explain, not an error to retry.
    if (isNoTeamError(error, NO_TEAM.CODE)) return { kind: "no_team" }
    return { kind: "error", message: explain(error) }
  }
}

// "just now", or "6 min ago" / "2 h ago".
function ago(iso?: string) {
  if (!iso) return ""
  const text = timeAgo(new Date(iso))
  return text === "just now" ? text : `${text} ago`
}

// Team folders: one tree per team. The URL's ?folder= keeps the place on reload.
export function FilesView() {
  const router = useRouter()
  const whiteboardOn = useWhiteboardEnabled()
  const params = useSearchParams()
  const folderId = params.get("folder") || ROOT
  const showTrash = params.get("view") === "trash"
  // Another team's workspace, for a folder shared from there (?ws=). Set before anything below
  // fetches: the explorer's tree loads in its own effects, which run before this page's.
  const ws = params.get("ws")
  setFoldersWorkspace(ws)
  // Two layouts over the same data: cards (grid) or tree + list + preview (explorer).
  // Explorer is the default; ?mode=grid (or this browser's last choice) switches to cards.
  const mode: "grid" | "explorer" = (params.get("mode") ?? storedMode()) === "grid" ? "grid" : "explorer"

  const [state, setState] = useState<"off" | "no_team" | "ready" | "error">("ready")
  // Which view the data on screen belongs to; anything else is still loading.
  const [loadedFor, setLoadedFor] = useState<string | null>(null)
  const viewKey = `${ws ?? ""}|${folderId}|${showTrash ? "trash" : "folders"}`
  const [workspace, setWorkspace] = useState<Workspace | null>(null)
  const [items, setItems] = useState<Folder[]>([])
  const [role, setRole] = useState<Folder["role"]>()
  const [crumbs, setCrumbs] = useState<Crumb[]>([])
  const [cursor, setCursor] = useState<string | null>(null)
  const [message, setMessage] = useState("")
  const [dialog, setDialog] = useState<Dialogs>(null)
  const fileInput = useRef<HTMLInputElement>(null)
  // Ticked items, and the last one clicked for shift-click ranges. Both reset with the folder.
  const [selected, setSelected] = useState<Set<string>>(() => new Set())
  const [anchor, setAnchor] = useState<string | null>(null)
  const [selectionFor, setSelectionFor] = useState(viewKey)
  const [moving, setMoving] = useState(false)
  if (selectionFor !== viewKey) {
    setSelectionFor(viewKey)
    setSelected(new Set())
    setAnchor(null)
  }

  const go = useCallback(
    (next: { folder?: string; view?: "trash"; mode?: "grid" | "explorer" }) => {
      const search = new URLSearchParams()
      if (next.folder && next.folder !== ROOT) search.set("folder", next.folder)
      // Stay in the team's workspace this page is in, except at the top: that's your own.
      if (ws && next.folder && next.folder !== ROOT) search.set("ws", ws)
      if (next.view) search.set("view", next.view)
      const nextMode = next.mode ?? mode
      if (nextMode === "grid") search.set("mode", "grid")
      const query = search.toString()
      router.push(query ? `/files?${query}` : "/files")
    },
    [router, mode, ws]
  )

  function setMode(next: "grid" | "explorer") {
    try {
      localStorage.setItem(MODE_KEY, next)
    } catch {
      // private window or blocked storage: the URL still carries the mode
    }
    go({ folder: folderId, ...(showTrash ? { view: "trash" as const } : {}), mode: next })
  }

  // What you can do with an item: the ⋯ menu and right-click show the same list.
  function actionList(folder: Folder): Action[] {
    if (showTrash) {
      return canEdit(folder.role)
        ? [{ key: "restore", label: "Restore", icon: HistoryIcon, onSelect: () => void run(() => foldersApi.restore(folder), `Restored ${folder.name}`) }]
        : []
    }
    const open: Action = {
      key: "open",
      label: "Open",
      icon: folder.type === "folder" ? FolderIcon : folder.type === "note" ? FileTextIcon : folder.type === "whiteboard" ? PenToolIcon : FileIcon,
      onSelect: () => (folder.type === "folder" ? go({ folder: folder.id }) : openNode(folder)),
    }
    if (!canEdit(folder.role)) return [open]
    return [
      open,
      { key: "rename", label: "Rename", icon: PencilIcon, separatorBefore: true, onSelect: () => setDialog({ kind: "rename", folder }) },
      { key: "move", label: "Move", icon: ArrowRightIcon, onSelect: () => setDialog({ kind: "move", nodes: [folder] }) },
      ...(folder.role === "manager" ? [{ key: "share", label: "Share…", icon: UserPlusIcon, onSelect: () => setDialog({ kind: "share", folder }) }] : []),
      { key: "trash", label: "Move to trash", icon: ArchiveIcon, destructive: true, separatorBefore: true, onSelect: () => setDialog({ kind: "trash", folder }) },
    ]
  }

  // The same actions in both layouts.
  function actionsFor(folder: Folder) {
    if (showTrash) {
      return canEdit(folder.role) ? (
        <Button
          variant="outline"
          size="sm"
          className="relative z-10"
          onClick={() => void run(() => foldersApi.restore(folder), `Restored ${folder.name}`)}
        >
          <HistoryIcon data-icon="inline-start" aria-hidden="true" />
          Restore
        </Button>
      ) : null
    }
    return <ActionsButton label={`Actions for ${folder.name}`} actions={actionList(folder)} className="relative z-10" />
  }

  const openNode = (node: Folder) => {
    if (node.type === "whiteboard") return router.push(`/boards/${encodeURIComponent(node.id)}${wsQuery(ws)}`)
    // Documents open in the full-page editor.
    if (node.type === "note") return router.push(`/docs/${encodeURIComponent(node.id)}${wsQuery(ws)}`)
    setDialog(node.type === "file" ? { kind: "file", node } : null)
  }

  // Apply a fetched view, unless the user has already moved on to another one.
  const apply = useCallback((key: string, view: View) => {
    if (view.kind === "ready") {
      setWorkspace(view.workspace)
      setItems(view.items)
      setRole(view.role)
      setCursor(view.cursor)
      setCrumbs(view.crumbs)
    }
    if (view.kind === "error") setMessage(view.message)
    setState(view.kind)
    setLoadedFor(key)
  }, [])

  const load = useCallback(
    () => fetchView(folderId, showTrash, ws).then((view) => apply(viewKey, view)),
    [folderId, showTrash, ws, viewKey, apply]
  )

  // A folder you opened (not the top level or the trash), once its name has loaded.
  const here = loadedFor === viewKey && !showTrash && folderId !== ROOT ? crumbs[crumbs.length - 1] : undefined
  useRecordVisit(here ? { kind: "folder", id: folderId, title: here.name, href: folderHref(folderId, ws), detail: crumbs[crumbs.length - 2]?.name ?? "Folders" } : null)

  const reload = useRef(load)
  useEffect(() => {
    reload.current = load
  }, [load])

  // Into the folder being viewed, or another one when a file is dropped onto it.
  async function uploadNew(file: File, into?: { id: string; name: string }) {
    const toastId = toast.loading(`Uploading ${file.name}…`)
    try {
      await foldersApi.upload(file, { parentId: into?.id ?? folderId }, (status) => toast.loading(`${status} ${file.name}…`, { id: toastId }))
      toast.success(into && into.id !== folderId ? `Added ${file.name} to ${into.name}` : `Added ${file.name}`, {
        id: toastId,
        description: "It passed the security scan.",
      })
      await load()
    } catch (error) {
      toast.error(`Couldn't add ${file.name}`, { id: toastId, description: explain(error) })
    }
  }
  // A file sent from a tab that was closed before its scan finished shows up here.
  useEffect(() => {
    void foldersApi.resumeUploads((item) => {
      if (item.outcome === "added") toast.success(`Added ${item.upload.name}`, { description: "It passed the security scan." })
      else toast.error(`Couldn't add ${item.upload.name}`, { description: item.message })
      void reload.current()
    })
  }, [])

  useEffect(() => {
    let cancelled = false
    void fetchView(folderId, showTrash, ws).then((view) => {
      if (!cancelled) apply(viewKey, view)
    })
    return () => {
      cancelled = true
    }
  }, [folderId, showTrash, ws, viewKey, apply])

  // ?file= opens that file's panel: a single file someone shared with you.
  const fileParam = params.get("file")
  useEffect(() => {
    if (!fileParam) return
    let cancelled = false
    foldersApi.node(fileParam).then(
      (node) => !cancelled && setDialog({ kind: "file", node }),
      (error) => !cancelled && toast.error("Couldn't open that file", { description: explain(error) })
    )
    return () => {
      cancelled = true
    }
  }, [fileParam, ws])

  // Folders other teams shared with you or the whole organization, under your own top folder.
  const [shared, setShared] = useState<SharedFolder[] | null>(null)
  const showShared = !ws && folderId === ROOT && !showTrash
  useEffect(() => {
    if (!showShared) return
    let cancelled = false
    foldersApi.shared().then(
      (page) => !cancelled && setShared(page.items),
      () => !cancelled && setShared([])
    )
    return () => {
      cancelled = true
    }
  }, [showShared, viewKey])

  const phase = loadedFor === viewKey ? state : "loading"
  // Moving between folders keeps the page in place; only the list itself reloads.
  const showPage = phase === "ready" || (phase === "loading" && workspace !== null)

  async function loadMore() {
    if (!cursor) return
    try {
      const page = await foldersApi.children(folderId, cursor)
      // A second click on "Load more" brings the same page again; show each item once.
      setItems((current) => [...current, ...page.items.filter((item) => !current.some((shown) => shown.id === item.id))])
      setCursor(page.next_cursor)
    } catch (error) {
      toast.error("Couldn't load more folders", { description: explain(error) })
    }
  }

  // Every write returns the folder's new rev; a 409 means someone changed it first.
  async function run(action: () => Promise<unknown>, done: string) {
    try {
      await action()
      toast.success(done)
      setDialog(null)
      await load()
    } catch (error) {
      const stale = error instanceof FoldersError && error.code === "rev_conflict"
      toast.error(stale ? "Someone changed this folder first" : "Couldn't save", {
        description: stale ? "The list has been refreshed. Try again." : explain(error),
      })
      if (stale) await load()
    }
  }

  // One request per item (there's no batch move), a few at a time, then one toast for them all.
  // Anything that didn't move stays ticked, so it can be tried again.
  async function moveMany(nodes: Folder[], target: string, label: string) {
    if (nodes.length === 0) return
    setMoving(true)
    const toastId = toast.loading(nodes.length === 1 ? `Moving ${nodes[0].name}…` : `Moving ${nodes.length} items…`)
    const results = await settleLimited(nodes, MOVE_CONCURRENCY, (node) => foldersApi.move(node, target))
    const failed = nodes.filter((_, index) => !results[index].ok)
    const failures = results.flatMap((result, index) =>
      result.ok
        ? []
        : [
            {
              name: nodes[index].name,
              // A 409: someone changed it since the list loaded. The refresh below picks up their change.
              reason:
                result.error instanceof FoldersError && result.error.code === "rev_conflict"
                  ? "Someone changed it first. Try again."
                  : explain(result.error),
            },
          ]
    )
    const summary = moveSummary(
      nodes.map((node) => node.name),
      failures,
      label
    )
    if (summary.ok) toast.success(summary.title, { id: toastId })
    else toast.error(summary.title, { id: toastId, description: summary.description })
    setSelected(new Set(failed.map((node) => node.id)))
    setMoving(false)
    setDialog(null)
    await load()
  }

  const movable = (node: Folder) => !showTrash && canEdit(node.role)
  const selectable = items.filter(movable)
  const picked = selectable.filter((node) => selected.has(node.id))
  const selection: Selection | undefined = showTrash
    ? undefined
    : {
        has: (id) => selected.has(id),
        can: movable,
        count: picked.length,
        selectable: selectable.length,
        all: picked.length === 0 ? false : picked.length === selectable.length ? true : "indeterminate",
        toggleAll: () => setSelected(picked.length === selectable.length ? new Set() : new Set(selectable.map((node) => node.id))),
        toggle: (node, shift) => {
          const on = !selected.has(node.id)
          // Shift-click sets the whole range to what this item is changing to.
          const ids = shift ? rangeIds(selectable.map((each) => each.id), anchor, node.id) : [node.id]
          setSelected((current) => {
            const next = new Set(current)
            for (const id of ids) {
              if (on) next.add(id)
              else next.delete(id)
            }
            return next
          })
          setAnchor(node.id)
        },
      }

  const drag = useNodeDrag({
    parentId: folderId,
    dragged: (node) => (selected.has(node.id) ? picked : [node]),
    canUploadHere: !showTrash && canEdit(role),
    onMove: (nodes, target) => void moveMany(nodes, target.id, target.name),
    onUpload: (files, target) => files.forEach((file) => void uploadNew(file, target)),
  })
  // Only the page's own folder list moves things; the trash only restores.
  const dnd = showTrash ? undefined : drag
  const teamName = useTeamLabel(workspace?.team_name ?? "")
  // The top folder reads "Shared files": a team named like the app ("NutShell") looked like a product label.
  const rootLabel = workspace ? "Shared files" : "All folders"

  const emptyText = showTrash ? "The trash is empty." : canEdit(role) ? "Nothing here yet. Create or upload something to get started." : "Nothing here yet."

  return (
    <main className={cn("mx-auto flex flex-col gap-6 px-4 py-6", mode === "explorer" ? "max-w-screen-2xl" : "max-w-screen-xl")}>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex flex-col gap-1">
          <h1 className="flex items-center gap-2 text-3xl font-semibold tracking-tight">
            <FolderIcon className="size-6" aria-hidden="true" />
            Folders
          </h1>
          <p className="text-muted-foreground">
            {ws && workspace ? `Shared with you from the ${teamName} team.` : workspace ? `Shared files for the ${teamName} team.` : "Your team's shared folders."}
          </p>
        </div>
        {showPage && (
          <div className="flex flex-wrap gap-2">
            <TeamSwitcher />
            {!showTrash && (
              <FilesSearch
                onPick={(hit) => (hit.type === "folder" ? go({ folder: hit.id }) : (go({ folder: hit.parent_id ?? ROOT }), openNode(hit)))}
              />
            )}
            <ToggleGroup
              type="single"
              variant="outline"
              value={mode}
              onValueChange={(value) => value && setMode(value as "grid" | "explorer")}
              aria-label="Layout"
            >
              <ToggleGroupItem value="explorer" aria-label="Explorer">
                Explorer
              </ToggleGroupItem>
              <ToggleGroupItem value="grid" aria-label="Grid">
                Grid
              </ToggleGroupItem>
            </ToggleGroup>
            <Button variant="outline" onClick={() => go(showTrash ? { folder: ROOT } : { view: "trash" })}>
              {showTrash ? <FolderIcon data-icon="inline-start" aria-hidden="true" /> : <Trash2Icon data-icon="inline-start" aria-hidden="true" />}
              {showTrash ? "Back to folders" : "Trash"}
            </Button>
            {!showTrash && canEdit(role) && (
              <>
                <input
                  ref={fileInput}
                  type="file"
                  className="sr-only"
                  tabIndex={-1}
                  aria-hidden="true"
                  onChange={(event) => {
                    const picked = event.target.files?.[0]
                    event.target.value = ""
                    if (picked) void uploadNew(picked)
                  }}
                />
                <Button variant="outline" onClick={() => fileInput.current?.click()}>
                  <FileIcon data-icon="inline-start" aria-hidden="true" />
                  Upload
                </Button>
                <Button variant="outline" onClick={() => setDialog({ kind: "document" })}>
                  <FileTextIcon data-icon="inline-start" aria-hidden="true" />
                  New document
                </Button>
                {whiteboardOn ? (
                  <Button variant="outline" onClick={() => setDialog({ kind: "board" })}>
                    <PenToolIcon data-icon="inline-start" aria-hidden="true" />
                    New board
                  </Button>
                ) : null}
                {folderId !== ROOT && role === "manager" ? (
                  <Button
                    variant="outline"
                    onClick={() =>
                      setDialog({
                        kind: "share",
                        // The rev comes from the access the dialog loads.
                        folder: { id: folderId, type: "folder", name: crumbs.at(-1)?.name ?? "this folder", parent_id: crumbs.at(-2)?.id ?? ROOT, rev: 0 },
                      })
                    }
                  >
                    <UserPlusIcon data-icon="inline-start" aria-hidden="true" />
                    Share
                  </Button>
                ) : null}
                <Button onClick={() => setDialog({ kind: "create" })}>
                  <PlusIcon data-icon="inline-start" aria-hidden="true" />
                  New folder
                </Button>
              </>
            )}
          </div>
        )}
      </div>

      {showPage && !showTrash && (
        <Breadcrumb>
          <BreadcrumbList>
            <BreadcrumbItem>
              {crumbs.length === 0 ? (
                <BreadcrumbPage>All folders</BreadcrumbPage>
              ) : (
                <BreadcrumbLink asChild>
                  <Link
                    href="/files"
                    className={cn("rounded-sm px-1", drag.overId === ROOT && dropHighlight)}
                    {...drag.target({ id: ROOT, name: rootLabel, ancestors: [] })}
                  >
                    All folders
                  </Link>
                </BreadcrumbLink>
              )}
            </BreadcrumbItem>
            {crumbs.map((crumb, index) => (
              <span key={crumb.id} className="contents">
                <BreadcrumbSeparator />
                <BreadcrumbItem>
                  {index === crumbs.length - 1 ? (
                    <BreadcrumbPage>{crumb.name}</BreadcrumbPage>
                  ) : (
                    <BreadcrumbLink asChild>
                      <Link
                        href={folderHref(crumb.id, ws)}
                        className={cn("rounded-sm px-1", drag.overId === crumb.id && dropHighlight)}
                        {...drag.target({ id: crumb.id, name: crumb.name, ancestors: [ROOT, ...crumbs.slice(0, index).map((above) => above.id)] })}
                      >
                        {crumb.name}
                      </Link>
                    </BreadcrumbLink>
                  )}
                </BreadcrumbItem>
              </span>
            ))}
          </BreadcrumbList>
        </Breadcrumb>
      )}

      {showPage && selection && (selection.count > 0 || (mode === "grid" && phase === "ready" && selection.selectable > 0)) && (
        <div className="flex min-h-9 flex-wrap items-center gap-3">
          {/* The explorer has its select-all in the table header. */}
          {mode === "grid" && selection.selectable > 0 && (
            <label className="flex items-center gap-2 text-sm text-muted-foreground">
              <SelectBox label="Select all" checked={selection.all} onToggle={() => selection.toggleAll()} />
              Select all
            </label>
          )}
          {selection.count > 0 && (
            <SelectionBar
              count={selection.count}
              busy={moving}
              onMove={() => setDialog({ kind: "move", nodes: picked })}
              onClear={() => setSelected(new Set())}
            />
          )}
        </div>
      )}

      {/* Where drag and drop is described for screen readers. */}
      <p className="sr-only" aria-live="polite">
        {drag.announcement}
      </p>

      {phase === "loading" && mode === "grid" && (
        <div className="grid auto-rows-fr gap-3 sm:grid-cols-2 lg:grid-cols-3" aria-busy="true" aria-label="Loading folders">
          {Array.from({ length: 6 }, (_, i) => (
            <Skeleton key={i} className="h-20 rounded-xl" />
          ))}
        </div>
      )}

      {phase === "off" && (
        <div className="rounded-xl border border-dashed p-10 text-center">
          <p className="font-medium">Folders are coming soon</p>
          <p className="mt-1 text-sm text-muted-foreground">They&apos;re built but not switched on yet.</p>
        </div>
      )}

      {phase === "no_team" && <NoTeamNotice />}

      {phase === "error" && (
        <div role="alert" className="flex flex-col items-center gap-3 rounded-xl border p-10 text-center">
          <p className="font-medium">Couldn&apos;t open this folder</p>
          <p className="text-sm text-muted-foreground">{message}</p>
          <div className="flex gap-2">
            <Button variant="outline" onClick={() => void load()}>
              Try again
            </Button>
            <Button variant="outline" asChild>
              <Link href="/files">All folders</Link>
            </Button>
          </div>
        </div>
      )}

      {phase === "ready" && items.length === 0 && mode === "grid" && (
        <div
          className={cn("rounded-xl border border-dashed p-10 text-center text-sm text-muted-foreground", drag.overId === folderId && dropHighlight)}
          {...(dnd ? dnd.target({ id: folderId, name: crumbs.at(-1)?.name ?? rootLabel, ancestors: [], role }, { filesOnly: true }) : {})}
        >
          {emptyText}
        </div>
      )}

      {(phase === "ready" || phase === "loading") && mode === "explorer" && (
        // Files dragged in from the computer upload into the folder being viewed.
        <div
          className={cn("rounded-xl", drag.overId === folderId && "ring-2 ring-ring")}
          {...(dnd ? dnd.target({ id: folderId, name: crumbs.at(-1)?.name ?? rootLabel, ancestors: [], role }, { filesOnly: true }) : {})}
        >
          <ExplorerView
            items={items}
            loading={phase === "loading"}
            emptyText={emptyText}
            folderId={folderId}
            crumbs={crumbs}
            rootLabel={rootLabel}
            showTrash={showTrash}
            onOpenFolder={(id) => go({ folder: id })}
            onOpen={openNode}
            actions={actionsFor}
            contextActions={actionList}
            selection={selection}
            drag={dnd}
          />
        </div>
      )}

      {phase === "ready" && items.length > 0 && mode === "grid" && (
        <ul
          className={cn("grid auto-rows-fr gap-3 rounded-xl sm:grid-cols-2 lg:grid-cols-3", drag.overId === folderId && "ring-2 ring-ring ring-offset-4 ring-offset-background")}
          {...(dnd ? dnd.target({ id: folderId, name: crumbs.at(-1)?.name ?? rootLabel, ancestors: [], role }, { filesOnly: true }) : {})}
        >
          {items.map((folder) => {
            const checked = selection?.has(folder.id) ?? false
            const target =
              dnd && folder.type === "folder"
                ? dnd.target({ id: folder.id, name: folder.name, ancestors: [ROOT, ...crumbs.map((crumb) => crumb.id)], role: folder.role })
                : undefined
            return (
              <RightClickActions key={folder.id} actions={actionList(folder)}>
              <li
                data-selected={checked || undefined}
                {...(dnd && movable(folder) ? dnd.source(folder) : {})}
                {...target}
                className={cn(
                  "group relative flex flex-col gap-3 rounded-xl border bg-card p-4 transition-shadow hover:-translate-y-0.5 hover:shadow-md motion-safe:transition-transform motion-safe:animate-in motion-safe:fade-in motion-safe:duration-200",
                  checked && "border-foreground/40 bg-muted/40",
                  target && drag.overId === folder.id && dropHighlight
                )}
              >
                {/* Every card gets one, so a row of cards lines up. */}
                {!showTrash && <Thumbnail node={folder} variant="card" />}
                <div className="flex items-start gap-3">
                {selection && (
                  <SelectBox
                    label={`Select ${folder.name}`}
                    checked={checked}
                    disabled={!selection.can(folder)}
                    onToggle={(shift) => selection.toggle(folder, shift)}
                    className="relative z-10 mt-1"
                  />
                )}
                {folder.type === "note" ? (
                  <FileTextIcon className="mt-0.5 size-5 shrink-0 text-muted-foreground" aria-hidden="true" />
                ) : folder.type === "whiteboard" ? (
                  <PenToolIcon className="mt-0.5 size-5 shrink-0 text-muted-foreground" aria-hidden="true" />
                ) : folder.type === "file" ? (
                  <FileIcon className="mt-0.5 size-5 shrink-0 text-muted-foreground" aria-hidden="true" />
                ) : (
                  <FolderIcon className="mt-0.5 size-5 shrink-0 text-muted-foreground" aria-hidden="true" />
                )}
                <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                  {showTrash ? (
                    <span className="truncate font-medium">{folder.name}</span>
                  ) : folder.type !== "folder" ? (
                    <button
                      type="button"
                      onClick={() => openNode(folder)}
                      className="truncate text-left font-medium after:absolute after:inset-0 after:rounded-xl focus-visible:outline-none focus-visible:after:ring-[3px] focus-visible:after:ring-ring/50"
                    >
                      {folder.name}
                    </button>
                  ) : (
                    <Link
                      href={folderHref(folder.id, ws)}
                      className="truncate font-medium after:absolute after:inset-0 after:rounded-xl focus-visible:outline-none focus-visible:after:ring-[3px] focus-visible:after:ring-ring/50"
                    >
                      {folder.name}
                    </Link>
                  )}
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                    {(showTrash ? folder.deleted_by : folder.created_by) && (
                      <ActorBadge actor={(showTrash ? folder.deleted_by : folder.created_by)!} interactive={false} />
                    )}
                    <span>
                      {showTrash ? "Trashed" : "Updated"} {ago(showTrash ? folder.deleted_at : folder.updated_at)}
                    </span>
                    {folder.type !== "folder" && folder.current_version && (
                      <span>
                        v{folder.current_version}
                        {folder.size !== undefined ? ` · ${nodeSize(folder.size)}` : ""}
                      </span>
                    )}
                    <ScopeBadge scope={folder.scope} />
                  </div>
                </div>
                {actionsFor(folder)}
                </div>
              </li>
              </RightClickActions>
            )
          })}
        </ul>
      )}

      {showShared && shared && shared.length > 0 ? <SharedSections items={shared} /> : null}

      {phase === "ready" && cursor && !showTrash && (
        <Button variant="outline" className="self-center" onClick={() => void loadMore()}>
          Load more
        </Button>
      )}

      <NameDialog
        open={dialog?.kind === "rename"}
        title="Rename folder"
        initial={dialog?.kind === "rename" ? dialog.folder.name : ""}
        submitLabel="Rename"
        onClose={() => setDialog(null)}
        onSubmit={(name) => (dialog?.kind === "rename" ? run(() => foldersApi.rename(dialog.folder, name), `Renamed to ${name}`) : Promise.resolve())}
      />

      <NewFolderDialog
        open={dialog?.kind === "create"}
        parentId={folderId}
        parentName={crumbs.at(-1)?.name}
        onClose={() => setDialog(null)}
        onCreated={(created) => {
          toast.success(`Created ${created.name}`)
          setDialog(null)
          void load()
        }}
      />

      {dialog?.kind === "share" && (
        <ShareDialog
          folder={dialog.folder}
          onClose={() => setDialog(null)}
          onSaved={() => {
            setDialog(null)
            void load()
          }}
        />
      )}

      <NameDialog
        open={dialog?.kind === "document"}
        title="New document"
        initial=""
        submitLabel="Create document"
        onClose={() => setDialog(null)}
        onSubmit={async (name) => {
          try {
            const created = await foldersApi.createNote(folderId, name, "")
            setDialog(null)
            router.push(`/docs/${encodeURIComponent(created.id)}`)
          } catch (error) {
            toast.error(explain(error))
          }
        }}
      />

      <NameDialog
        open={dialog?.kind === "board"}
        title="New board"
        initial=""
        submitLabel="Create board"
        onClose={() => setDialog(null)}
        onSubmit={async (name) => {
          try {
            const board = await foldersApi.createBoard(folderId, name)
            setDialog(null)
            router.push(`/boards/${encodeURIComponent(board.id)}`)
          } catch (error) {
            toast.error(explain(error))
          }
        }}
      />

      {dialog?.kind === "file" && (
        <FilePanel file={dialog.node} canEdit={canEdit(dialog.node.role)} onClose={() => setDialog(null)} onChanged={() => void load()} />
      )}
      {dialog?.kind === "note" && (
        <NoteDialog
          note={dialog.node}
          parentId={folderId}
          canEdit={dialog.node ? canEdit(dialog.node.role) : canEdit(role)}
          onClose={() => setDialog(null)}
          onChanged={() => void load()}
        />
      )}

      {dialog?.kind === "move" && (
        <MoveDialog
          nodes={dialog.nodes}
          onClose={() => setDialog(null)}
          onMove={(target, label) =>
            dialog.nodes.length === 1 ? run(() => foldersApi.move(dialog.nodes[0], target), `Moved to ${label}`) : moveMany(dialog.nodes, target, label)
          }
        />
      )}

      <Dialog open={dialog?.kind === "trash"} onOpenChange={(open) => !open && setDialog(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Move “{dialog?.kind === "trash" ? dialog.folder.name : ""}” to the trash?</DialogTitle>
            <DialogDescription>Everything inside goes with it. You can restore it from the trash at any time.</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDialog(null)}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              onClick={() => dialog?.kind === "trash" && void run(() => foldersApi.trash(dialog.folder), `Moved ${dialog.folder.name} to the trash`)}
            >
              Move to trash
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </main>
  )
}

// Folders other teams shared: with you or your team ("Shared with me"), or with the whole
// organization ("Organization"). Each opens in its own team's workspace.
function SharedSections({ items }: { items: SharedFolder[] }) {
  const groups = [
    { key: "shared", title: "Shared with me", icon: UsersIcon, items: items.filter((item) => item.section === "shared") },
    { key: "organization", title: "Organization", icon: Building2Icon, items: items.filter((item) => item.section === "organization") },
  ].filter((group) => group.items.length > 0)
  return (
    <div className="flex flex-col gap-6">
      {groups.map(({ key, title, icon: Icon, items: list }) => (
        <section key={key} aria-label={title} className="flex flex-col gap-3">
          <h2 className="flex items-center gap-2 text-sm font-medium text-muted-foreground">
            <Icon className="size-4" aria-hidden="true" />
            {title}
          </h2>
          <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {list.map((folder) => (
              <li
                key={`${folder.ws_id}:${folder.id}`}
                className="group relative flex items-start gap-3 rounded-xl border bg-card p-4 transition-shadow hover:-translate-y-0.5 hover:shadow-md motion-safe:transition-transform motion-safe:animate-in motion-safe:fade-in motion-safe:duration-200"
              >
                {folder.type === "note" ? (
                  <FileTextIcon className="mt-0.5 size-5 shrink-0 text-muted-foreground" aria-hidden="true" />
                ) : folder.type === "whiteboard" ? (
                  <PenToolIcon className="mt-0.5 size-5 shrink-0 text-muted-foreground" aria-hidden="true" />
                ) : folder.type === "file" ? (
                  <FileIcon className="mt-0.5 size-5 shrink-0 text-muted-foreground" aria-hidden="true" />
                ) : (
                  <FolderIcon className="mt-0.5 size-5 shrink-0 text-muted-foreground" aria-hidden="true" />
                )}
                <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                  <Link
                    href={sharedHref(folder)}
                    className="truncate font-medium after:absolute after:inset-0 after:rounded-xl focus-visible:outline-none focus-visible:after:ring-[3px] focus-visible:after:ring-ring/50"
                  >
                    {folder.name}
                  </Link>
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                    {folder.team_name ? <SharedFrom team={folder.team_name} /> : null}
                    <span>{folder.role === "viewer" ? "Can view" : folder.role === "manager" ? "Can manage" : "Can edit"}</span>
                    <ScopeBadge scope={folder.scope} />
                  </div>
                </div>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  )
}

// Where a shared item opens: folders in Folders, documents and boards on their own pages, and
// a single file in Folders' file panel, all in the team's workspace that shared it.
function sharedHref(item: SharedFolder) {
  if (item.type === "note") return `/docs/${encodeURIComponent(item.id)}${wsQuery(item.ws_id)}`
  if (item.type === "whiteboard") return `/boards/${encodeURIComponent(item.id)}${wsQuery(item.ws_id)}`
  if (item.type === "file") return `/files?ws=${encodeURIComponent(item.ws_id)}&file=${encodeURIComponent(item.id)}`
  return folderHref(item.id, item.ws_id)
}

function SharedFrom({ team }: { team: string }) {
  return <span>From {useTeamLabel(team)}</span>
}

function NameDialog({
  open,
  title,
  initial,
  submitLabel,
  onClose,
  onSubmit,
}: {
  open: boolean
  title: string
  initial: string
  submitLabel: string
  onClose: () => void
  onSubmit: (name: string) => Promise<void>
}) {
  const [name, setName] = useState(initial)
  const [busy, setBusy] = useState(false)
  // Reset the field each time the dialog opens.
  const [lastOpen, setLastOpen] = useState(open)
  if (open !== lastOpen) {
    setLastOpen(open)
    if (open) setName(initial)
  }
  const trimmed = name.trim()
  const invalid = trimmed.length > 120 || /[\\/]/.test(trimmed) || trimmed === "." || trimmed === ".."

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent>
        <form
          className="flex flex-col gap-4"
          onSubmit={async (event) => {
            event.preventDefault()
            if (!trimmed || invalid) return
            setBusy(true)
            await onSubmit(trimmed)
            setBusy(false)
          }}
        >
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
          </DialogHeader>
          <div className="flex flex-col gap-2">
            <Label htmlFor="folder-name">Name</Label>
            <Input
              id="folder-name"
              value={name}
              onChange={(event) => setName(event.target.value)}
              autoFocus
              required
              maxLength={120}
              aria-invalid={invalid || undefined}
              aria-describedby={invalid ? "folder-name-error" : undefined}
            />
            {invalid && (
              <p id="folder-name-error" className="text-sm text-destructive">
                Names can&apos;t contain / or \, or be . or ..
              </p>
            )}
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={!trimmed || invalid || busy}>
              {submitLabel}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

// Pick a destination by browsing the tree. The folders being moved (and so their
// subfolders) can't be chosen; the API also rejects cycles.
function MoveDialog({
  nodes,
  onClose,
  onMove,
}: {
  nodes: Folder[]
  onClose: () => void
  onMove: (target: string, label: string) => Promise<void>
}) {
  const [at, setAt] = useState<Crumb[]>([])
  const [options, setOptions] = useState<Folder[] | null>(null)
  const current = at.at(-1)?.id ?? ROOT
  const label = at.at(-1)?.name ?? "All folders"
  const what = nodes.length === 1 ? `“${nodes[0].name}”` : `${nodes.length} items`
  const movingIds = nodes.map((node) => node.id).join("/")

  useEffect(() => {
    let cancelled = false
    foldersApi
      .children(current)
      .then((page) => {
        if (!cancelled) setOptions(page.items.filter((item) => item.type === "folder" && !movingIds.split("/").includes(item.id)))
      })
      .catch(() => {
        if (!cancelled) setOptions([])
      })
    return () => {
      cancelled = true
    }
  }, [current, movingIds])

  const sameParent = nodes.every((node) => current === (node.parent_id ?? ROOT))

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Move {what}</DialogTitle>
          <DialogDescription>Open a folder, then move {what} into it.</DialogDescription>
        </DialogHeader>
        <div className="flex flex-wrap items-center gap-1 text-sm">
          <button type="button" className="hover:underline" onClick={() => setAt([])}>
            All folders
          </button>
          {at.map((crumb, index) => (
            <span key={crumb.id} className="flex items-center gap-1">
              <span aria-hidden="true">/</span>
              <button type="button" className="hover:underline" onClick={() => setAt(at.slice(0, index + 1))}>
                {crumb.name}
              </button>
            </span>
          ))}
        </div>
        <ul className="flex max-h-64 flex-col gap-1 overflow-y-auto rounded-lg border p-1" aria-label="Folders">
          {options === null && <Skeleton className="h-9" />}
          {options?.length === 0 && <li className="p-2 text-sm text-muted-foreground">No subfolders here.</li>}
          {options?.map((option) => (
            <li key={option.id}>
              <button
                type="button"
                onClick={() => {
                  setOptions(null)
                  setAt([...at, { id: option.id, name: option.name }])
                }}
                className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-muted focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none"
              >
                <FolderIcon className="size-4 text-muted-foreground" aria-hidden="true" />
                <span className="truncate">{option.name}</span>
              </button>
            </li>
          ))}
        </ul>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button disabled={sameParent} onClick={() => void onMove(current, label)}>
            Move here
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
