"use client"

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { toast } from "sonner"
import { EditorContent, useEditor } from "@tiptap/react"
import StarterKit from "@tiptap/starter-kit"
import { Markdown } from "@tiptap/markdown"
import Collaboration from "@tiptap/extension-collaboration"
import CollaborationCaret from "@tiptap/extension-collaboration-caret"
import { TaskItem, TaskList } from "@tiptap/extension-list"
import { TableKit } from "@tiptap/extension-table"
import type { Node as PMNode } from "@tiptap/pm/model"

import { useAuthUser } from "@/components/auth/auth-gate"
import { PageBreak, PageLink, type PaperLayout, PaperPages, setPaperLayout } from "@/components/docs/doc-extensions"
import { MermaidBlock } from "@/components/docs/mermaid-block"
import { EditorToolbar } from "@/components/docs/editor-toolbar"
import { Backlinks, PagePicker } from "@/components/docs/page-picker"
import {
  ArchiveIcon,
  CheckIcon,
  ChevronDownIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  CopyIcon,
  DownloadIcon,
  FileTextIcon,
  FolderIcon,
  LockIcon,
  PencilIcon,
  PlusIcon,
  PrinterIcon,
  UserPlusIcon,
  WifiIcon,
  WifiOffIcon,
} from "@/components/icons"
import { type Action, ActionsButton } from "@/components/action-menu"
import { ShareDialog } from "@/components/files/folder-access"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Skeleton } from "@/components/ui/skeleton"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { colorFor, LiveProvider, type LiveStatus } from "@/lib/docs-live"
import { mergeLines, missingVersions } from "@/lib/docs-merge"
import { type Crumb, docHref, type Folder, folderHref, FoldersError, foldersApi, foldersWorkspace, setFoldersWorkspace } from "@/lib/folders-api"
import { cleanPageName, nextUntitled } from "@/lib/page-names"
import { cn } from "@/lib/utils"
import { useRecordVisit } from "@/lib/recent"

const SAVED_CHECK_MS = 30_000
const FIRST_CHECK_MS = 2_000 // long enough to hear who else is here
const AUTOSAVE_MS = 2 * 60_000
const VIEW_KEY = "nutshell.docs.view"
const INCH = 96
const MARGIN = INCH
const SHEET_GAP = 24
// Sheets at the browser's 96 pixels to an inch, so the screen matches what prints.
const SHEETS = {
  letter: { label: "Letter", css: "letter", width: 8.5 * INCH, height: 11 * INCH },
  a4: { label: "A4", css: "A4", width: 794, height: 1123 },
}
type SheetSize = keyof typeof SHEETS

function storedView(): "flow" | "pages" {
  try {
    return localStorage.getItem(VIEW_KEY) === "pages" ? "pages" : "flow"
  } catch {
    return "flow" // private window or blocked storage
  }
}

function explain(error: unknown) {
  return error instanceof FoldersError ? error.message : "Something went wrong. Try again."
}

type Loaded = { note: Folder; body: string; crumbs: Crumb[]; rootId: string; canEdit: boolean }
type FollowLink = (id: string | null, name: string, pos: number) => void

function documentExtensions() {
  return [
    // Collaboration brings its own undo history (per person), so StarterKit's is off.
    StarterKit.configure({ undoRedo: false, link: { openOnClick: false, autolink: true, protocols: ["https"] } }),
    TaskList,
    TaskItem.configure({ nested: true }),
    PageLink,
    PageBreak,
    PaperPages,
    MermaidBlock,
    // Grid tables, saved as markdown tables. Markdown keeps no column widths, so no dragging them.
    TableKit.configure({ table: { resizable: false } }),
    Markdown,
  ]
}

function clickPageLink(node: PMNode, nodePos: number, event: MouseEvent, follow: FollowLink) {
  if (node.type.name !== "pageLink") return false
  event.preventDefault()
  follow(node.attrs.id, node.attrs.name, nodePos)
  return true
}

// The link is a real <a> so it can be opened in a new tab; a plain click stays in the app.
// Web links open in a new tab while reading; while editing, a click only places the cursor.
const linkClickStaysInApp = {
  click: (view: { editable: boolean }, event: MouseEvent) => {
    const target = event.target as HTMLElement
    const link = target.closest?.("a[data-page-link]")
    if (link && !event.ctrlKey && !event.metaKey) event.preventDefault()
    const web = target.closest?.("a[href^='https://']")
    if (web && !link && !view.editable) {
      event.preventDefault()
      window.open((web as HTMLAnchorElement).href, "_blank", "noopener,noreferrer")
    }
    return false
  },
}

// A document page: the page tree on the left, the editor on the right.
// workspace: another team's, when the document is in a folder they shared (?ws=).
export function DocumentView({ documentId, workspace = null }: { documentId: string; workspace?: string | null }) {
  // Before anything below fetches: the page tree loads in its own effects.
  setFoldersWorkspace(workspace)
  const [loaded, setLoaded] = useState<Loaded | null>(null)
  const [failure, setFailure] = useState<string | null>(null)
  // Bumped when a page is added or renamed, so the tree reloads.
  const [treeVersion, setTreeVersion] = useState(0)
  const refreshTree = useCallback(() => setTreeVersion((v) => v + 1), [])

  useEffect(() => {
    let cancelled = false
    void (async () => {
      try {
        // readNote has the text; node has your role on it (readNote's copy doesn't).
        const [read, path, node] = await Promise.all([foldersApi.readNote(documentId), foldersApi.path(documentId), foldersApi.node(documentId)])
        const crumbs = path.items
        // The document that owns the tree: the outermost document above this page (or this page).
        let rootId = documentId
        for (const crumb of crumbs) {
          if (crumb.id === documentId) break
          const node = await foldersApi.readNote(crumb.id).catch(() => null)
          if (node) {
            rootId = crumb.id
            break
          }
        }
        if (!cancelled) {
          const note = { ...read.note, role: node.role }
          setLoaded({ note, body: read.body ?? "", crumbs, rootId, canEdit: node.role === "editor" || node.role === "manager" })
        }
      } catch (error) {
        if (!cancelled) setFailure(explain(error))
      }
    })()
    return () => {
      cancelled = true
    }
  }, [documentId])

  if (failure) {
    return (
      <div className="flex min-h-[60vh] flex-col items-center justify-center gap-3 p-8 text-center">
        <FileTextIcon className="size-10 text-muted-foreground" aria-hidden="true" />
        <h1 className="text-lg font-semibold">Couldn&apos;t open this document</h1>
        <p className="max-w-sm text-sm text-muted-foreground">{failure}</p>
        <Button asChild variant="outline">
          <Link href="/files">Back to Folders</Link>
        </Button>
      </div>
    )
  }

  return (
    <div className="mx-auto flex min-h-[calc(100svh-3.5rem)] max-w-screen-2xl">
      <PageTree rootId={loaded?.rootId ?? null} currentId={documentId} canEdit={loaded?.canEdit ?? false} version={treeVersion} onChange={refreshTree} />
      <main className="min-w-0 flex-1">
        {loaded ? <Editor key={documentId} loaded={loaded} onRenamed={refreshTree} /> : <EditorSkeleton />}
      </main>
    </div>
  )
}

// -- page tree ---------------------------------------------------------------------

const NAME_TRIES = 5

/** The names of every item directly inside a folder or page. */
async function siblingNames(parentId: string) {
  const names: string[] = []
  let cursor: string | null = null
  do {
    const page: Awaited<ReturnType<typeof foldersApi.children>> = await foldersApi.children(parentId, cursor)
    names.push(...page.items.map((item) => item.name))
    cursor = page.next_cursor
  } while (cursor)
  return names
}

function PageTree({ rootId, currentId, canEdit, version, onChange }: { rootId: string | null; currentId: string; canEdit: boolean; version: number; onChange: () => void }) {
  const router = useRouter()
  const [root, setRoot] = useState<Folder | null>(null)

  useEffect(() => {
    if (!rootId) return
    let cancelled = false
    void foldersApi.readNote(rootId).then((r) => !cancelled && setRoot(r.note)).catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [rootId, version])

  // "Untitled 3" after Untitled 1 and 2; someone adding one at the same moment just bumps the number.
  const addPage = async (parentId: string) => {
    try {
      const names = await siblingNames(parentId)
      for (let attempt = 1; ; attempt += 1) {
        const name = nextUntitled(names)
        try {
          const page = await foldersApi.createNote(parentId, name, "")
          onChange()
          router.push(docHref(page.id))
          return
        } catch (error) {
          if (!(error instanceof FoldersError && error.code === "name_taken") || attempt >= NAME_TRIES) throw error
          names.push(name)
        }
      }
    } catch (error) {
      toast.error(explain(error))
    }
  }

  return (
    <aside aria-label="Pages" className="hidden w-64 shrink-0 flex-col gap-2 border-r bg-muted/30 p-3 md:flex">
      <Button asChild variant="ghost" size="sm" className="justify-start">
        <Link href={root?.parent_id && root.parent_id !== "root" ? folderHref(root.parent_id, foldersWorkspace()) : "/files"}>
          <ChevronLeftIcon aria-hidden="true" /> Folders
        </Link>
      </Button>
      {root ? (
        <ul role="tree" aria-label="Pages in this document" className="flex flex-col">
          <TreeItem key={`${root.id}:${version}`} node={root} depth={0} currentId={currentId} canEdit={canEdit} onAdd={addPage} initiallyOpen />
        </ul>
      ) : (
        <div className="flex flex-col gap-2">
          <Skeleton className="h-6 w-full" />
          <Skeleton className="h-6 w-3/4" />
        </div>
      )}
      {canEdit && root ? (
        <Button variant="ghost" size="sm" className="justify-start text-muted-foreground" onClick={() => void addPage(currentId)}>
          <PlusIcon aria-hidden="true" /> Add page here
        </Button>
      ) : null}
    </aside>
  )
}

function TreeItem({
  node,
  depth,
  currentId,
  canEdit,
  onAdd,
  initiallyOpen = false,
}: {
  node: Folder
  depth: number
  currentId: string
  canEdit: boolean
  onAdd: (parentId: string) => void
  initiallyOpen?: boolean
}) {
  const [open, setOpen] = useState(initiallyOpen)
  const [children, setChildren] = useState<Folder[] | null>(null)

  useEffect(() => {
    if (!open || children) return
    let cancelled = false
    void foldersApi
      .children(node.id)
      .then((page) => !cancelled && setChildren(page.items.filter((item) => item.type === "note")))
      .catch(() => !cancelled && setChildren([]))
    return () => {
      cancelled = true
    }
  }, [open, children, node.id])

  const current = node.id === currentId
  return (
    <li role="treeitem" aria-expanded={open} aria-selected={current}>
      <div className={cn("group flex items-center gap-1 rounded-md pr-1 text-sm hover:bg-muted", current && "bg-muted font-medium")} style={{ paddingLeft: depth * 12 }}>
        <button type="button" aria-label={open ? `Collapse ${node.name}` : `Expand ${node.name}`} onClick={() => setOpen((o) => !o)} className="rounded p-1 text-muted-foreground hover:text-foreground">
          {open ? <ChevronDownIcon className="size-3.5" aria-hidden="true" /> : <ChevronRightIcon className="size-3.5" aria-hidden="true" />}
        </button>
        <Link href={docHref(node.id)} aria-current={current ? "page" : undefined} className="min-w-0 flex-1 truncate py-1">
          {node.name}
        </Link>
        {canEdit ? (
          <button type="button" aria-label={`Add a page inside ${node.name}`} onClick={() => onAdd(node.id)} className="rounded p-1 text-muted-foreground opacity-0 group-hover:opacity-100 hover:text-foreground focus-visible:opacity-100">
            <PlusIcon className="size-3.5" aria-hidden="true" />
          </button>
        ) : null}
      </div>
      {open && children?.length ? (
        <ul role="group">
          {children.map((child) => (
            <TreeItem key={child.id} node={child} depth={depth + 1} currentId={currentId} canEdit={canEdit} onAdd={onAdd} initiallyOpen={currentId === child.id} />
          ))}
        </ul>
      ) : null}
    </li>
  )
}

// -- editor ----------------------------------------------------------------------

function Editor({ loaded, onRenamed }: { loaded: Loaded; onRenamed: () => void }) {
  const me = useAuthUser()
  const [status, setStatus] = useState<LiveStatus>("connecting")
  const [readOnly, setReadOnly] = useState(!loaded.canEdit)
  // Pages open for reading; Edit switches the editor on. A new, empty page opens ready to write.
  const [mode, setMode] = useState<"view" | "edit">(() => (loaded.canEdit && !loaded.body.trim() ? "edit" : "view"))
  const editing = mode === "edit" && !readOnly
  const [note, setNote] = useState(loaded.note)
  // In: the page or folder it sits in (the crumbs end with this page).
  useRecordVisit({ kind: "document", id: note.id, title: note.name, href: docHref(note.id), detail: loaded.crumbs.at(-2)?.name })
  // Your role on this page (a save returns the page without it).
  const role = loaded.note.role
  const [renameAsked, setRenameAsked] = useState(0)
  const [sharing, setSharing] = useState(false)
  const [trashing, setTrashing] = useState(false)
  const [saving, setSaving] = useState(false)
  // A version saved outside the editor that overlaps edits made here: someone has to choose.
  const [overlap, setOverlap] = useState<{ version: number; body: string } | null>(null)
  const dirty = useRef(false)
  const provider = useMemo(() => new LiveProvider(loaded.note.id), [loaded.note.id])
  const live = status !== "off"
  const router = useRouter()
  const pickerKeys = useRef<((event: KeyboardEvent) => boolean) | null>(null)
  const followLink = useRef<FollowLink>(() => undefined)
  const follow = useCallback<FollowLink>((id, name, pos) => followLink.current(id, name, pos), [])
  // How you look at it is your own choice; the paper size belongs to the document.
  const [view, setView] = useState<"flow" | "pages">(storedView)
  const [size, setSize] = useState<SheetSize>("letter")
  const [pages, setPages] = useState(1)
  const sheet = SHEETS[size]
  // Read-only here: a saved version the live copy doesn't have, and whether an editor is here to bring it in.
  const [saved, setSaved] = useState<{ version: number; body: string } | null>(null)
  const [editorHere, setEditorHere] = useState(false)
  const savedCopy = readOnly && status === "live" && !editorHere ? saved : null

  useEffect(() => () => provider.destroy(), [provider])

  useEffect(() => {
    const settings = provider.doc.getMap<string>("document")
    const read = () => {
      const saved = settings.get("paper")
      if (saved === "letter" || saved === "a4") setSize(saved)
    }
    settings.observe(read)
    return () => settings.unobserve(read)
  }, [provider])

  function chooseSize(next: SheetSize) {
    setSize(next)
    if (!readOnly) provider.doc.getMap<string>("document").set("paper", next)
  }

  function chooseView(next: "flow" | "pages") {
    setView(next)
    try {
      localStorage.setItem(VIEW_KEY, next)
    } catch {
      // private window or blocked storage: it just won't be remembered
    }
  }

  const editor = useEditor(
    {
      immediatelyRender: false,
      editable: false,
      extensions: [
        ...documentExtensions(),
        Collaboration.configure({ document: provider.doc }),
        CollaborationCaret.configure({
          provider: { awareness: provider.awareness },
          user: { name: me?.name ?? "You", color: colorFor(me?._id ?? "me") },
        }),
      ],
      editorProps: {
        attributes: { class: "nutshell-doc", "aria-label": `Document: ${loaded.note.name}` },
        handleKeyDown: (_view, event) => pickerKeys.current?.(event) ?? false,
        handleClickOn: (_view, _pos, node, nodePos, event) => clickPageLink(node, nodePos, event, follow),
        handleDOMEvents: linkClickStaysInApp,
      },
    },
    [provider]
  )

  // The newest saved version the live copy includes. Lives in the document so everyone agrees.
  const markApplied = useCallback(
    (version: number) => {
      const wasDirty = dirty.current
      provider.doc.getMap<string>("document").set("applied_version", String(version))
      dirty.current = wasDirty // bookkeeping, not an edit worth a new version
    },
    [provider]
  )

  // Connect once the editor is bound to the document, then follow the relay.
  useEffect(() => {
    if (!editor) return
    const offs = [
      provider.on("status", setStatus),
      // Once connected, the relay's answer (from your folder role) decides.
      provider.on("readOnly", setReadOnly),
      provider.on("rejected", () => toast.error("That change is too large to sync. Others won't see it; try splitting it up.")),
      // Exactly one browser loads the saved markdown into an empty live page.
      provider.on("seed", () => {
        if (loaded.body.trim()) editor.commands.setContent(loaded.body, { contentType: "markdown" })
        markApplied(loaded.note.current_version ?? 0)
        dirty.current = false // it's what's already saved
      }),
    ]
    provider.doc.on("update", () => {
      dirty.current = true
    })
    void provider.connect()
    return () => offs.forEach((off) => off())
  }, [editor, provider, loaded.body, loaded.note.current_version, loaded.canEdit, markApplied])

  // Live editing off (switched off or unavailable): edit the saved markdown directly.
  useEffect(() => {
    if (!editor || status !== "off") return
    editor.commands.setContent(loaded.body, { contentType: "markdown" })
    dirty.current = false
  }, [editor, status, loaded.body])

  useEffect(() => {
    editor?.setEditable(editing)
  }, [editor, editing])

  // Go to a linked page; a link with no page yet makes one here (or finds it by name) first.
  useEffect(() => {
    followLink.current = (id, name, pos) => {
      void (async () => {
        let target = id
        try {
          if (!target && name.length >= 2) {
            const { items } = await foldersApi.search(name, "note")
            target = items.find((item) => item.name.toLowerCase() === name.toLowerCase())?.id ?? null
          }
          if (!target) {
            if (readOnly) return void toast.error(`There's no page called “${name}” yet`)
            target = (await foldersApi.createNote(loaded.note.id, name, "")).id
          }
          // Remember which page it is, so a later rename doesn't break the link.
          if (!readOnly && !id && editor && editor.state.doc.nodeAt(pos)?.type.name === "pageLink") {
            editor.view.dispatch(editor.state.tr.setNodeMarkup(pos, undefined, { id: target, name }))
          }
          router.push(docHref(target))
        } catch (error) {
          toast.error(explain(error))
        }
      })()
    }
  }, [editor, readOnly, loaded.note.id, router])

  useEffect(() => {
    if (!editor) return
    setPaperLayout(editor, !savedCopy && view === "pages" ? { contentHeight: sheet.height - MARGIN * 2, gap: MARGIN * 2 + SHEET_GAP, onPages: setPages } : null)
  }, [editor, view, sheet.height, savedCopy])

  // Bring in a version saved outside the editor (an agent's update_note, a restore). The
  // live copy is what people see, so it would stay invisible, and the next save would bury it.
  // True when it overlaps edits made here and someone has to choose.
  const bringInSaved = useCallback(async () => {
    if (!editor) return false
    const applied = Number(provider.doc.getMap<string>("document").get("applied_version") ?? 0)
    const { items } = await foldersApi.versions(loaded.note.id)
    const missing = missingVersions(items, applied)
    if (!missing) {
      const newest = Math.max(0, ...items.map((v) => v.version))
      if (newest > applied) markApplied(newest)
      return false
    }
    const [base, latest] = await Promise.all([foldersApi.readNote(loaded.note.id, missing.base), foldersApi.readNote(loaded.note.id, missing.latest)])
    // Compare what the editor would write, so formatting differences don't look like edits.
    const manager = editor.markdown
    const tidy = (text: string) => (manager ? manager.serialize(manager.parse(text)) : text)
    const theirs = tidy(latest.body ?? "")
    const merged = mergeLines(tidy(base.body ?? ""), tidy(editor.getMarkdown()), theirs)
    setNote(latest.note)
    if (merged === null) {
      setOverlap({ version: missing.latest, body: theirs })
      return true
    }
    editor.commands.setContent(merged, { contentType: "markdown" })
    markApplied(missing.latest)
    if (merged === theirs) dirty.current = false // nothing here that isn't in that version
    toast.info("Updated with a version saved outside this editor")
    return false
  }, [editor, provider, loaded.note.id, markApplied])

  const save = useCallback(
    async (reason?: string) => {
      if (!editor) return
      setSaving(true)
      try {
        let current = note
        let overlapped = false
        try {
          current = await foldersApi.updateNote(current, editor.getMarkdown(), reason)
        } catch (error) {
          // Someone else (or an agent) saved first: base on the newest version and try once more.
          if (!(error instanceof FoldersError && error.code === "version_conflict")) throw error
          // Autosave waits while someone chooses; pressing Save version means this text.
          overlapped = live && (await bringInSaved())
          if (overlapped && reason === "autosave") return
          const fresh = await foldersApi.readNote(note.id)
          current = await foldersApi.updateNote(fresh.note, editor.getMarkdown(), reason)
        }
        setNote(current)
        // The live copy is this version now. Tell view-only browsers straight away.
        if (live && !overlapped) markApplied(current.current_version ?? 0)
        dirty.current = false
        if (!reason) toast.success("Saved a new version")
      } catch (error) {
        toast.error(explain(error))
      } finally {
        setSaving(false)
      }
    },
    [editor, note, live, bringInSaved, markApplied]
  )

  // One browser in the room writes an autosave version every couple of minutes while there are changes.
  useEffect(() => {
    if (!live || readOnly) return
    const timer = setInterval(() => {
      if (dirty.current && !overlap && provider.isSaver()) void save("autosave")
    }, AUTOSAVE_MS)
    return () => clearInterval(timer)
  }, [live, readOnly, overlap, provider, save])

  // One browser in the room watches for versions saved outside the editor, starting straight away.
  useEffect(() => {
    if (status !== "live" || readOnly || overlap) return
    const check = () => {
      if (provider.isSaver()) void bringInSaved().catch(() => undefined) // the next check retries
    }
    const first = setTimeout(check, FIRST_CHECK_MS)
    const timer = setInterval(check, SAVED_CHECK_MS)
    return () => {
      clearTimeout(first)
      clearInterval(timer)
    }
  }, [status, readOnly, overlap, provider, bringInSaved])

  // Someone else chose while this banner was up.
  useEffect(() => {
    if (!overlap) return
    const settings = provider.doc.getMap<string>("document")
    const read = () => {
      if (Number(settings.get("applied_version") ?? 0) >= overlap.version) setOverlap(null)
    }
    settings.observe(read)
    return () => settings.unobserve(read)
  }, [overlap, provider])

  // A view-only browser can't update the live copy. With no editor here to do it, that copy can be
  // empty (nobody has opened the page) or behind (an agent saved since), so it shows the saved text.
  useEffect(() => {
    if (status !== "live" || !readOnly) return
    const settings = provider.doc.getMap<string>("document")
    const applied = () => Number(settings.get("applied_version") ?? 0)
    const check = () =>
      void foldersApi
        .readNote(loaded.note.id)
        .then((latest) => {
          const version = latest.note.current_version ?? 0
          setSaved(version > applied() ? { version, body: latest.body ?? "" } : null)
        })
        .catch(() => undefined) // the next check retries
    const caughtUp = () => setSaved((copy) => (copy && applied() >= copy.version ? null : copy))
    const whoIsHere = () => setEditorHere(provider.editorHere())
    check()
    whoIsHere()
    const timer = setInterval(check, SAVED_CHECK_MS)
    settings.observe(caughtUp)
    provider.awareness.on("change", whoIsHere)
    return () => {
      clearInterval(timer)
      settings.unobserve(caughtUp)
      provider.awareness.off("change", whoIsHere)
    }
  }, [status, readOnly, provider, loaded.note.id])

  // Done: back to reading, with a version for what changed.
  function finishEditing() {
    setMode("view")
    if (dirty.current) void save()
  }

  const parentHref = note.parent_id?.startsWith("nte_")
    ? docHref(note.parent_id)
    : note.parent_id && note.parent_id !== "root"
      ? folderHref(note.parent_id, foldersWorkspace())
      : "/files"

  async function trash() {
    try {
      try {
        await foldersApi.trash(note)
      } catch (error) {
        // Changed since this page loaded (a new version, a rename): trash the latest copy.
        if (!(error instanceof FoldersError && error.code === "rev_conflict")) throw error
        await foldersApi.trash(await foldersApi.node(note.id))
      }
      toast.success(`Moved ${note.name} to the trash`)
      router.push(parentHref)
    } catch (error) {
      toast.error(explain(error))
    }
  }

  function download() {
    const text = editor?.getMarkdown() ?? loaded.body
    const url = URL.createObjectURL(new Blob([text], { type: "text/markdown;charset=utf-8" }))
    const a = Object.assign(document.createElement("a"), { href: url, download: `${note.name.replace(/[\\/:*?"<>|]+/g, "-")}.md` })
    a.click()
    URL.revokeObjectURL(url)
  }

  // The page's own ⋯ menu.
  const actions: Action[] = [
    ...(!readOnly
      ? [
          editing
            ? { key: "done", label: "Done editing", icon: CheckIcon, onSelect: finishEditing }
            : { key: "edit", label: "Edit", icon: PencilIcon, onSelect: () => setMode("edit") },
          { key: "rename", label: "Rename…", icon: PencilIcon, movesFocus: true, onSelect: () => setRenameAsked((n) => n + 1) },
        ]
      : []),
    ...(role === "manager" ? [{ key: "share", label: "Share…", icon: UserPlusIcon, onSelect: () => setSharing(true) }] : []),
    {
      key: "link",
      label: "Copy link",
      icon: CopyIcon,
      separatorBefore: !readOnly || role === "manager",
      onSelect: () =>
        void navigator.clipboard.writeText(new URL(docHref(note.id), window.location.origin).href).then(
          () => toast.success("Link copied"),
          () => toast.error("Couldn't copy the link")
        ),
    },
    { key: "download", label: "Download as Markdown", icon: DownloadIcon, onSelect: download },
    { key: "print", label: "Print / PDF", icon: PrinterIcon, onSelect: () => window.print() },
    { key: "folder", label: "Open where it lives", icon: FolderIcon, onSelect: () => router.push(parentHref) },
    ...(!readOnly ? [{ key: "trash", label: "Move to trash", icon: ArchiveIcon, destructive: true, separatorBefore: true, onSelect: () => setTrashing(true) }] : []),
  ]

  function settleOverlap(useTheirs: boolean) {
    if (!overlap || !editor) return
    if (useTheirs) editor.commands.setContent(overlap.body, { contentType: "markdown" })
    markApplied(overlap.version)
    setOverlap(null)
  }

  // The live editor stays mounted behind a saved copy, so it's ready when an editor arrives.
  const content = (
    <>
      <div hidden={Boolean(savedCopy)}>{editor ? <EditorContent editor={editor} /> : <EditorSkeleton />}</div>
      {savedCopy ? (
        <SavedCopy
          key={savedCopy.version}
          body={savedCopy.body}
          follow={follow}
          paper={view === "pages" ? { contentHeight: sheet.height - MARGIN * 2, gap: MARGIN * 2 + SHEET_GAP, onPages: setPages } : null}
        />
      ) : null}
    </>
  )

  return (
    <div className={cn("mx-auto flex w-full flex-col gap-4 px-6 py-6", view === "pages" ? "max-w-[60rem]" : "max-w-3xl")}>
      {/* The size the browser's print dialog and Save as PDF use. */}
      <style>{`@page { size: ${sheet.css}; margin: 1in; }`}</style>
      <nav aria-label="Breadcrumb" className="flex flex-wrap items-center gap-1 text-sm text-muted-foreground">
        <Link href="/files" className="hover:underline">
          Folders
        </Link>
        {loaded.crumbs.map((crumb) => (
          <span key={crumb.id} className="flex items-center gap-1">
            <ChevronRightIcon className="size-3.5" aria-hidden="true" />
            {crumb.id === note.id ? (
              <span className="text-foreground">{note.name}</span>
            ) : (
              <Link href={crumb.id.startsWith("nte_") ? docHref(crumb.id) : folderHref(crumb.id, foldersWorkspace())} className="hover:underline">
                {crumb.name}
              </Link>
            )}
          </span>
        ))}
      </nav>
      <header className="flex flex-wrap items-center gap-3">
        <PageTitle note={note} canRename={editing} renameAsked={renameAsked} onRenamed={(next) => {
          setNote((current) => ({ ...current, name: next.name, rev: next.rev }))
          onRenamed()
        }} />
        <div className="flex items-center gap-2" aria-live="polite">
          {readOnly ? (
            <Badge variant="outline">
              <LockIcon aria-hidden="true" /> View only
            </Badge>
          ) : editing ? (
            <Badge variant="outline">
              <PencilIcon aria-hidden="true" /> Editing
            </Badge>
          ) : null}
          {status === "live" ? (
            <Badge variant="outline">
              <WifiIcon aria-hidden="true" /> Live
            </Badge>
          ) : status === "reconnecting" ? (
            <Badge variant="outline">
              <WifiOffIcon aria-hidden="true" /> Reconnecting… your edits are kept
            </Badge>
          ) : status === "off" ? (
            editing ? <Badge variant="outline">Editing alone</Badge> : null
          ) : (
            <Badge variant="outline">Connecting…</Badge>
          )}
          {editing ? (
            <Button size="sm" variant="outline" disabled={saving} onClick={() => void save()}>
              Save version
            </Button>
          ) : null}
          {!readOnly ? (
            editing ? (
              <Button size="sm" variant="outline" onClick={finishEditing}>
                <CheckIcon data-icon="inline-start" aria-hidden="true" />
                Done
              </Button>
            ) : (
              <Button size="sm" variant="outline" onClick={() => setMode("edit")}>
                <PencilIcon data-icon="inline-start" aria-hidden="true" />
                Edit
              </Button>
            )
          ) : null}
          <ActionsButton label={`Actions for ${note.name}`} actions={actions} />
        </div>
      </header>
      {overlap ? (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-3 text-sm print:hidden">
          <p>Version {overlap.version} was saved outside this editor and changes the same part as edits made here. It stays in the version history either way.</p>
          <div className="flex gap-2">
            <Button size="sm" variant="outline" onClick={() => settleOverlap(false)}>
              Keep this text
            </Button>
            <Button size="sm" variant="outline" onClick={() => settleOverlap(true)}>
              Use version {overlap.version}
            </Button>
          </div>
        </div>
      ) : null}
      <div className="flex flex-wrap items-center justify-between gap-2 print:hidden">
        <p className="text-xs text-muted-foreground">
          Version {note.current_version}
          {live && editing ? " · saves a version automatically every few minutes" : ""}
          {editing ? " · hover a button to see its shortcut" : ""}
        </p>
        <div className="flex items-center gap-2">
          <ToggleGroup type="single" variant="outline" size="sm" value={view} onValueChange={(value) => value && chooseView(value as "flow" | "pages")} aria-label="Page layout">
            <ToggleGroupItem value="flow">Continuous</ToggleGroupItem>
            <ToggleGroupItem value="pages">Pages</ToggleGroupItem>
          </ToggleGroup>
          {view === "pages" && (
            <Select value={size} onValueChange={(value) => chooseSize(value as SheetSize)}>
              <SelectTrigger size="sm" aria-label="Paper size" className="w-24">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {(Object.keys(SHEETS) as SheetSize[]).map((key) => (
                  <SelectItem key={key} value={key}>
                    {SHEETS[key].label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
          <Button size="sm" variant="outline" onClick={() => window.print()}>
            <PrinterIcon data-icon="inline-start" aria-hidden="true" />
            Print / PDF
          </Button>
        </div>
      </div>
      {editor && editing ? <EditorToolbar editor={editor} /> : null}
      {savedCopy ? <p className="text-xs text-muted-foreground print:hidden">Showing the last saved version. Changes appear here live once someone who can edit opens this page.</p> : null}
      {view === "pages" ? (
        // Gray desk, white sheets: the sheets are painted behind one continuous editor.
        <div className="overflow-x-auto rounded-lg bg-muted p-4">
          <div
            className="nutshell-print-root nutshell-paper mx-auto shadow-sm"
            style={
              {
                width: sheet.width,
                minHeight: pages * sheet.height + (pages - 1) * SHEET_GAP,
                padding: MARGIN,
                "--nutshell-sheet": `${sheet.height}px`,
                "--nutshell-sheet-gap": `${SHEET_GAP}px`,
              } as React.CSSProperties
            }
          >
            {content}
          </div>
        </div>
      ) : (
        <div className="nutshell-print-root rounded-lg border bg-background px-6 py-5">{content}</div>
      )}
      {editor && editing ? <PagePicker editor={editor} currentId={note.id} keysRef={pickerKeys} /> : null}
      <Backlinks documentId={note.id} />
      {sharing ? <ShareDialog folder={{ ...note, role }} onClose={() => setSharing(false)} onSaved={() => setSharing(false)} /> : null}
      <Dialog open={trashing} onOpenChange={setTrashing}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Move “{note.name}” to the trash?</DialogTitle>
            <DialogDescription>Pages inside it go with it. You can restore it from the trash in Folders at any time.</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setTrashing(false)}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              onClick={() => {
                setTrashing(false)
                void trash()
              }}
            >
              Move to trash
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}

// The page's name. Anyone who can edit renames it in place: Enter or leaving the box saves, Escape doesn't.
// renameAsked: bumped by the page's Rename action, which opens the box in either mode.
function PageTitle({ note, canRename, renameAsked, onRenamed }: { note: Folder; canRename: boolean; renameAsked: number; onRenamed: (next: Folder) => void }) {
  const [draft, setDraft] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [asked, setAsked] = useState(renameAsked)
  if (asked !== renameAsked) {
    setAsked(renameAsked)
    setDraft(note.name)
  }

  async function commit() {
    if (draft === null || busy) return
    const name = cleanPageName(draft)
    if (!name || name === note.name) return setDraft(null)
    setBusy(true)
    try {
      let next: Folder
      try {
        next = await foldersApi.rename(note, name)
      } catch (error) {
        // Someone changed the page first (a new version, a move): rename the latest copy once.
        if (!(error instanceof FoldersError && error.code === "rev_conflict")) throw error
        next = await foldersApi.rename(await foldersApi.node(note.id), name)
      }
      onRenamed(next)
      setDraft(null)
    } catch (error) {
      toast.error(error instanceof FoldersError && error.code === "name_taken" ? `There's already a page called “${name}” here` : explain(error))
    } finally {
      setBusy(false)
    }
  }

  if (draft === null) {
    return canRename ? (
      <h1 className="min-w-0 flex-1 text-2xl font-semibold">
        <button
          type="button"
          title="Rename this page"
          onClick={() => setDraft(note.name)}
          className="block max-w-full truncate rounded-md px-1 -mx-1 text-left hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {note.name}
        </button>
      </h1>
    ) : (
      <h1 className="min-w-0 flex-1 truncate text-2xl font-semibold">{note.name}</h1>
    )
  }
  return (
    <Input
      autoFocus
      aria-label="Page name"
      value={draft}
      maxLength={200}
      disabled={busy}
      onChange={(event) => setDraft(event.target.value)}
      onFocus={(event) => event.target.select()}
      onBlur={() => void commit()}
      onKeyDown={(event) => {
        if (event.key === "Enter") {
          event.preventDefault()
          void commit()
        } else if (event.key === "Escape") setDraft(null)
      }}
      className="h-10 min-w-0 flex-1 text-2xl font-semibold md:text-2xl"
    />
  )
}

// The saved text in a plain read-only editor, separate from the live document.
function SavedCopy({ body, follow, paper }: { body: string; follow: FollowLink; paper: PaperLayout | null }) {
  const editor = useEditor({
    immediatelyRender: false,
    editable: false,
    extensions: documentExtensions(),
    content: body,
    contentType: "markdown",
    editorProps: {
      attributes: { class: "nutshell-doc" },
      handleClickOn: (_view, _pos, node, nodePos, event) => clickPageLink(node, nodePos, event, follow),
      handleDOMEvents: linkClickStaysInApp,
    },
  })
  const contentHeight = paper?.contentHeight
  const gap = paper?.gap
  const onPages = paper?.onPages

  useEffect(() => {
    if (!editor) return
    setPaperLayout(editor, contentHeight && gap && onPages ? { contentHeight, gap, onPages } : null)
  }, [editor, contentHeight, gap, onPages])

  return editor ? <EditorContent editor={editor} /> : <EditorSkeleton />
}

function EditorSkeleton() {
  return (
    <div className="flex flex-col gap-3 p-6">
      <Skeleton className="h-8 w-1/2" />
      <Skeleton className="h-4 w-full" />
      <Skeleton className="h-4 w-5/6" />
      <Skeleton className="h-4 w-2/3" />
    </div>
  )
}
