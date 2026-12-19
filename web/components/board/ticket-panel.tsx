"use client"

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react"
import { TicketFiles } from "@/components/files/ticket-files"
import { AttachButton, AttachmentsProvider, ComposerDrafts, MessageAttachments, useComposerFiles } from "@/components/chat/chat-files"
import { A2uiBlockView } from "@/components/a2ui/a2ui-block-view"
import { BlockDraft, BlockEditorButton } from "@/components/a2ui/block-editor"
import type { A2uiBlock } from "@/lib/a2ui-block"
import { uploadToTicket } from "@/lib/ticket-uploads"
import { usePathname, useRouter } from "next/navigation"

import { ACTOR_TYPES, AGENT_CONNECTION, EVENT_ACTIONS } from "@/shared/names"
import type { Category, Comment, CommentAttachment, Event, Ticket } from "@/lib/types"
import {
  CATEGORY_COLORS,
  CATEGORY_COLOR_NAMES,
  type CategoryColor,
} from "@/lib/categories"
import {
  getAgent,
  getUser,
} from "@/lib/mock-data"
import { useAuthUser } from "@/components/auth/auth-gate"
import { visibleAgentName } from "@/lib/agent-label"
import { useBoardDirectory } from "@/lib/use-board-directory"
import { useOrgPeople } from "@/lib/use-org-people"
import { useProjects } from "@/components/projects/projects-store"
import { absoluteTime } from "@/lib/format"
import { cn } from "@/lib/utils"
import { useRecordVisit } from "@/lib/recent"
import { ActorBadge, AgentTag, HumanAvatar } from "@/components/actor-badge"
import { ApprovalPanel } from "@/components/board/approval-panel"
import { ChangeHistory, versionForComment, withCommentEvents } from "@/components/board/change-history"
import { DeleteCardButton } from "@/components/board/delete-card-button"
import { TagInput } from "@/components/board/tag-input"
import { Button } from "@/components/ui/button"
import { Label } from "@/components/ui/label"
import { Separator } from "@/components/ui/separator"
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet"
import { Textarea } from "@/components/ui/textarea"
import { ExternalLinkIcon, HistoryIcon, PencilIcon, XIcon } from "@/components/icons"
import { InlineEdit } from "@/components/inline-edit"
import { commitUrl } from "@/lib/commit-links"
import { EmptyState } from "@/components/illustrations"
import { MarkdownView } from "@/components/markdown-view"
import { PeoplePicker } from "@/components/people/people-picker"
import { peopleFor } from "@/components/people/person-chip"
import { reviewersOf } from "@/lib/approval"

const CONNECTION_LABELS = {
  [AGENT_CONNECTION.MCP]: "MCP",
  [AGENT_CONNECTION.API_KEY]: "API key",
}

export type TicketActions = {
  onComment: (ticketKey: string, body: string, attachments?: CommentAttachment[], ui?: A2uiBlock) => void
  onMove: (ticketKey: string, status: string) => void
  onTagsChange: (ticketKey: string, tags: string[]) => void
  onDescriptionChange: (ticketKey: string, description: string, commit?: boolean) => void
  onTitleChange: (ticketKey: string, title: string) => void
  onColorChange: (ticketKey: string, color?: CategoryColor) => void
  onDueDateChange: (ticketKey: string, dueDate: string) => void
  onStartDateChange: (ticketKey: string, startDate: string) => void
  onReviewersChange: (ticketKey: string, reviewerIds: string[], names: string[]) => void
  onDelete: (ticketKey: string) => void
}

// Wide screens: the panel is docked at the right, next to the board, which stays usable.
const WIDE_QUERY = "(min-width: 1024px)"
const WIDTH_KEY = "nutshell.ticketPanel.width"
const DEFAULT_WIDTH = 576
const MIN_WIDTH = 384

function subscribeWide(onChange: () => void) {
  const mql = window.matchMedia(WIDE_QUERY)
  mql.addEventListener("change", onChange)
  return () => mql.removeEventListener("change", onChange)
}

// The panel's width; at most 60% of the window so the board keeps some room.
const clampWidth = (width: number) =>
  Math.round(Math.min(Math.max(width, MIN_WIDTH), Math.max(MIN_WIDTH, window.innerWidth * 0.6)))

// Shows the ticket named in the address (/projects/CLW/board/ticket/CLW-05) in a panel on the
// right of the board. Opening another card or row swaps the panel's ticket; closing it goes
// back to the board. On narrow screens it slides in over the board as a sheet instead.
export function TicketPanelFromUrl({
  projectKey,
  viewOnly = false,
  tickets,
  categories,
  tagSuggestions,
  comments,
  events,
  newCommentIds,
  ...actions
}: {
  projectKey: string
  // Shared with you to view: everything shows, nothing can be changed.
  viewOnly?: boolean
  tickets: Ticket[]
  categories: Category[]
  tagSuggestions: string[]
  comments: Comment[]
  events: Event[]
  newCommentIds: Set<string>
} & TicketActions) {
  const router = useRouter()
  const key = ticketKeyFromPath(usePathname())
  const ticket = tickets.find((t) => t.key === key)
  useRecordVisit(
    ticket ? { kind: "ticket", id: ticket.key, title: ticket.title, href: `/projects/${projectKey}/board/ticket/${ticket.key}`, detail: ticket.key } : null
  )
  const wide = useSyncExternalStore(subscribeWide, () => window.matchMedia(WIDE_QUERY).matches, () => true)
  const close = () => router.push(`/projects/${projectKey}/board`, { scroll: false })

  const detail = ticket ? (
    // Files on comments are looked up in Folders as the viewer, a page of chips at a time.
    <div className="@container">
    {viewOnly ? <p className="border-b bg-muted/40 px-6 py-2 text-xs text-muted-foreground">You can view this project but not change it.</p> : null}
    {/* A disabled fieldset turns every control inside off at once; links keep working. */}
    <fieldset disabled={viewOnly} className="contents">
    <AttachmentsProvider>
      <TicketDetail
        // A fresh detail (and comment draft) for each ticket.
        key={ticket.key}
        ticket={ticket}
        categories={categories}
        tagSuggestions={tagSuggestions}
        comments={comments.filter((c) => c.ticket_key === ticket.key)}
        events={events.filter((e) => e.ticket_key === ticket.key)}
        newCommentIds={newCommentIds}
        {...actions}
      />
    </AttachmentsProvider>
    </fieldset>
    </div>
  ) : null

  if (!wide) {
    return (
      <Sheet open={!!ticket} onOpenChange={(open) => !open && close()}>
        <SheetContent side="right" className="overflow-y-auto p-0 data-[side=right]:w-full data-[side=right]:sm:max-w-xl">
          <SheetTitle className="sr-only">{ticket ? `${ticket.key} ${ticket.title}` : "Ticket"}</SheetTitle>
          <SheetDescription className="sr-only">Ticket details, comments and history</SheetDescription>
          {detail}
        </SheetContent>
      </Sheet>
    )
  }
  return ticket ? <DockedPanel ticketKey={ticket.key} onClose={close}>{detail}</DockedPanel> : null
}

function DockedPanel({ ticketKey, onClose, children }: { ticketKey: string; onClose: () => void; children: React.ReactNode }) {
  const panel = useRef<HTMLElement>(null)
  // Remembered for each viewer; storage can be blocked, so it falls back to the default.
  const [width, setWidth] = useState(() => {
    try {
      const saved = Number(localStorage.getItem(WIDTH_KEY))
      return saved ? clampWidth(saved) : DEFAULT_WIDTH
    } catch {
      return DEFAULT_WIDTH
    }
  })
  const saveWidth = (next: number) => {
    setWidth(next)
    try {
      localStorage.setItem(WIDTH_KEY, String(next))
    } catch {
      // The width still applies for this visit.
    }
  }

  // Move focus to the panel when a ticket opens, so keyboard and screen reader users land on it.
  useEffect(() => {
    panel.current?.focus({ preventScroll: true })
  }, [ticketKey])

  const startResize = (event: React.PointerEvent<HTMLDivElement>) => {
    event.preventDefault()
    const startX = event.clientX
    const startWidth = width
    const move = (e: PointerEvent) => setWidth(clampWidth(startWidth + startX - e.clientX))
    const up = (e: PointerEvent) => {
      saveWidth(clampWidth(startWidth + startX - e.clientX))
      window.removeEventListener("pointermove", move)
      window.removeEventListener("pointerup", up)
    }
    window.addEventListener("pointermove", move)
    window.addEventListener("pointerup", up)
  }

  return (
    <aside
      ref={panel}
      tabIndex={-1}
      aria-labelledby={`ticket-title-${ticketKey}`}
      data-slot="ticket-panel"
      style={{ width }}
      onKeyDown={(event) => {
        // Esc closes the panel. Menus and dialogs opened from it render elsewhere in the page
        // but still pass their keys up here; their Esc only closes themselves.
        if (event.key !== "Escape" || event.defaultPrevented) return
        if (event.currentTarget.contains(event.target as Node)) onClose()
      }}
      className="sticky top-14 h-[calc(100svh-3.5rem)] shrink-0 self-start overflow-y-auto border-l pb-20 bg-background shadow-[-8px_0_24px_-16px_rgb(0_0_0/0.25)] outline-none animate-in fade-in slide-in-from-right-4 duration-200"
    >
      {/* Drag the left edge to resize; arrow keys work too. */}
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize ticket panel"
        aria-valuenow={width}
        aria-valuemin={MIN_WIDTH}
        tabIndex={0}
        onPointerDown={startResize}
        onKeyDown={(event) => {
          if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return
          event.preventDefault()
          saveWidth(clampWidth(width + (event.key === "ArrowLeft" ? 32 : -32)))
        }}
        className="sticky top-0 float-left -mb-[100%] h-full w-1.5 cursor-col-resize transition-colors hover:bg-foreground/15 focus-visible:bg-foreground/25 focus-visible:outline-none"
      />
      <Button
        variant="ghost"
        size="icon-sm"
        className="absolute top-4 right-4 z-10"
        onClick={onClose}
        aria-label="Close ticket"
      >
        <XIcon aria-hidden="true" />
      </Button>
      {children}
    </aside>
  )
}

// CLW-05 -> /projects/CLW/board/ticket/CLW-05
export const ticketHref = (key: string) =>
  `/projects/${key.split("-")[0]}/board/ticket/${encodeURIComponent(key)}`

// The ticket open in the panel, if any, so its card or row can be marked.
export const useOpenTicketKey = () => ticketKeyFromPath(usePathname())

function ticketKeyFromPath(pathname: string) {
  const match = pathname.match(/\/board\/ticket\/([^/]+)$/)
  return match ? decodeURIComponent(match[1]) : null
}

const noChange = () => {}

export const commentId = (c: Comment) =>
  `${c.ticket_key}-${c.author.id}-${c.created_at.getTime()}-${c.body.length}`

function TicketDetail({
  ticket,
  categories,
  tagSuggestions,
  comments,
  events,
  newCommentIds,
  onComment,
  onMove,
  onTagsChange,
  onDescriptionChange,
  onTitleChange,
  onColorChange,
  onDueDateChange,
  onStartDateChange,
  onReviewersChange,
  onDelete,
}: {
  ticket: Ticket
  categories: Category[]
  tagSuggestions: string[]
  comments: Comment[]
  events: Event[]
  newCommentIds: Set<string>
} & TicketActions) {
  const [draft, setDraft] = useState("")
  // The organization's people, and you (even before the directory loads). Never sample users.
  const reviewerOptions = useOrgPeople()
  const account = useAuthUser()
  const creator = ticket.created_by
  // Demo agents are in mock-data; real ones come from the live directory,
  // or from MongoDB through the board load when the directory isn't reachable
  const directory = useBoardDirectory()
  const { boardAgents } = useProjects()
  const agent =
    creator.type === ACTOR_TYPES.AGENT
      ? (getAgent(creator.id) ??
        directory.agents.find((a) => a._id === creator.id) ??
        boardAgents.find((a) => a._id === creator.id))
      : undefined
  const named =
    creator.type === ACTOR_TYPES.AGENT
      ? visibleAgentName(creator.name, creator.id, agent?.name)
      : undefined
  const agentName = named && named !== "Agent" ? named : undefined
  const owner =
    creator.type === ACTOR_TYPES.AGENT ? getUser(creator.acting_for) : undefined
  const ownerName =
    creator.type === ACTOR_TYPES.AGENT
      ? (creator.acting_for === account?._id ? account.name : owner?.name)
      : undefined
  const sorted = [...comments].sort(
    (a, b) => b.created_at.getTime() - a.created_at.getTime()
  )

  // Uploads go to Ticket files/<KEY>/ in Folders; picked files stay where they are.
  const files = useComposerFiles(
    useCallback((file: File, onStatus: (status: string) => void) => uploadToTicket(ticket.key, file, onStatus), [ticket.key]),
    noChange,
    "comment"
  )
  const canPost = Boolean(draft.trim()) && !files.busy
  // An A2UI block to send with the comment (NSB-90), made in the block editor.
  const [block, setBlock] = useState<A2uiBlock | null>(null)

  function postComment() {
    if (!canPost) return
    // Every file, note and board in Folders has a current version; the board re-checks each one as you.
    const attachments = files.ready.flatMap((item) => (item.version ? [{ file_id: item.file_id, version: item.version }] : []))
    onComment(ticket.key, draft.trim(), attachments, block ?? undefined)
    setDraft("")
    setBlock(null)
    files.clear()
  }

  return (
    // Sized by the panel, not the window: the commits column only appears when the panel is wide.
    <div className={cn("grid min-w-0 grid-cols-[minmax(0,1fr)]", ticket.linked_commits?.length && "@3xl:grid-cols-[minmax(0,1fr)_20rem]")}>
      <header className="flex flex-col gap-2 border-b p-6 pr-14 @3xl:col-span-2">
        <p className="font-mono text-xs text-muted-foreground">{ticket.key}</p>
        <h2 id={`ticket-title-${ticket.key}`} className="text-2xl font-semibold tracking-tight">
          <InlineEdit value={ticket.title} label="title" maxLength={200} wrap onSave={(title) => onTitleChange(ticket.key, title)} />
        </h2>
        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Move to column"
            className="h-8 rounded-md border bg-background px-2 text-sm"
            value={ticket.status}
            onChange={(event) => {
              const status = event.target.value
              if (status !== ticket.status) onMove(ticket.key, status)
            }}
          >
            {categories.map((c) => (
              <option key={c.slug} value={c.slug}>
                {c.name}
              </option>
            ))}
          </select>
          <DeleteCardButton ticketKey={ticket.key} onDelete={onDelete} labeled />
        </div>
        <ApprovalPanel
          ticket={ticket}
          categories={categories}
          reviewerName={reviewersOf(ticket).length > 0 ? peopleFor(reviewersOf(ticket), reviewerOptions).map((person) => person.name).join(" or ") : undefined}
        />
      </header>

      <div className="min-w-0">
        <DescriptionField
          value={ticket.description ?? ""}
          onSave={(description) => onDescriptionChange(ticket.key, description, true)}
        />

        {/* Who's involved */}
        <dl className="grid grid-cols-[6.5rem_minmax(0,1fr)] items-center gap-x-4 gap-y-3 p-6 text-sm sm:grid-cols-[8rem_minmax(0,1fr)]">
          <dt className="text-muted-foreground">Created by</dt>
          <dd>
            {agentName ? (
              <span className="inline-flex items-center gap-1.5">
                <AgentTag /> {agentName}
              </span>
            ) : (
              <ActorBadge actor={creator} />
            )}
          </dd>

          {creator.type === ACTOR_TYPES.AGENT && (
            <>
              <dt className="text-muted-foreground">Acting for</dt>
              <dd className="inline-flex items-center gap-1.5">
                {ownerName ? (
                  <>
                    <HumanAvatar name={ownerName} /> {ownerName}
                  </>
                ) : (
                  <span className="text-muted-foreground">Unknown owner</span>
                )}
              </dd>
            </>
          )}

          {agent && (
            <>
              <dt className="text-muted-foreground">Agent setup</dt>
              <dd>
                {visibleAgentName(agent.name, agent._id)} · via {CONNECTION_LABELS[agent.connection]}
              </dd>
            </>
          )}

          <dt className="self-start pt-2 text-muted-foreground">
            <Label htmlFor="ticket-tags" className="font-normal">
              Tags
            </Label>
          </dt>
          <dd>
            <TagInput
              id="ticket-tags"
              tags={ticket.tags ?? []}
              onChange={(tags) => onTagsChange(ticket.key, tags)}
              suggestions={tagSuggestions}
            />
          </dd>

          <dt className="text-muted-foreground">Card color</dt>
          <dd>
            <div
              className="flex flex-wrap items-center gap-2"
              aria-label="Card color"
            >
              <button
                type="button"
                aria-label="Default card color"
                aria-pressed={!ticket.card_color}
                title="Default"
                onClick={() => onColorChange(ticket.key, undefined)}
                className={cn(
                  "size-5 rounded-full border bg-card",
                  !ticket.card_color && "ring-2 ring-foreground ring-offset-2"
                )}
              />
              {CATEGORY_COLOR_NAMES.map((color) => (
                <button
                  key={color}
                  type="button"
                  aria-label={`${CATEGORY_COLORS[color].label} card color`}
                  aria-pressed={ticket.card_color === color}
                  title={CATEGORY_COLORS[color].label}
                  onClick={() => onColorChange(ticket.key, color)}
                  className={cn(
                    "size-5 rounded-full ring-offset-2 ring-offset-background",
                    CATEGORY_COLORS[color].dot,
                    ticket.card_color === color && "ring-2 ring-foreground"
                  )}
                />
              ))}
            </div>
          </dd>

          <dt className="self-start pt-1.5 text-muted-foreground">Reviewers</dt>
          <dd>
            <PeoplePicker
              label="Reviewers"
              value={reviewersOf(ticket)}
              people={reviewerOptions}
              empty="None"
              onChange={(ids) => onReviewersChange(ticket.key, ids, peopleFor(ids, reviewerOptions).map((person) => person.name))}
            />
          </dd>
          <dt className="text-muted-foreground">Start date</dt>
          <dd>
            <input
              aria-label="Start date"
              type="date"
              className="h-8 rounded-md border bg-background px-2 text-sm"
              value={ticket.start_date ?? ""}
              max={ticket.due_date}
              onChange={(event) => onStartDateChange(ticket.key, event.target.value)}
            />
          </dd>
          <dt className="text-muted-foreground">Due date</dt>
          <dd>
            <input
              aria-label="Due date"
              type="date"
              className="h-8 rounded-md border bg-background px-2 text-sm"
              value={ticket.due_date ?? ""}
              min={ticket.start_date}
              onChange={(event) => onDueDateChange(ticket.key, event.target.value)}
            />
          </dd>
        </dl>

        <TicketFiles ticketKey={ticket.key} />

        <Separator />

        {/* Change history: every version of the card, from the activity log */}
        <section className="flex flex-col gap-3 p-6">
          <h3 className="flex items-center gap-1.5 font-mono text-xs tracking-widest text-muted-foreground uppercase">
            <HistoryIcon className="size-3.5" aria-hidden /> Change history
          </h3>
          <ChangeHistory events={withCommentEvents(events, comments)} />
        </section>

        <Separator />

        {/* Activity: agent comments in a dashed box, human comments in a solid box */}
        <section className="flex flex-col gap-3 p-6">
          <h3 className="font-mono text-xs tracking-widest text-muted-foreground uppercase">
            Activity &amp; comments
          </h3>
          {sorted.length === 0 && (
            <EmptyState
              title="No comments yet"
              hint="Start the conversation below."
              className="py-2"
            />
          )}
          <ul className="flex flex-col gap-2">
            {sorted.map((comment) => {
              const id = commentId(comment)
              const byAgent = comment.author.type === ACTOR_TYPES.AGENT
              return (
                <li
                  key={id}
                  className={cn(
                    "flex flex-col gap-1.5 rounded-lg border p-3",
                    byAgent &&
                      "border-dashed border-muted-foreground/50 bg-muted/40",
                    newCommentIds.has(id) &&
                      "animate-in duration-300 fade-in slide-in-from-top-2"
                  )}
                >
                  <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                    <ActorBadge
                      actor={comment.author}
                      className="text-xs text-foreground"
                    />
                    <span className="shrink-0">
                      v{versionForComment(withCommentEvents(events, comments), comment) ?? "–"} · {absoluteTime(comment.created_at)}
                    </span>
                  </div>
                  <MarkdownView markdown={comment.body} compact lineBreaks />
                  {comment.ui ? <A2uiBlockView block={comment.ui} className="mt-2" /> : null}
                  {comment.attachments?.length ? <MessageAttachments attachments={comment.attachments} /> : null}
                </li>
              )
            })}
          </ul>

          <div className="mt-2 flex flex-col gap-2">
            <Label htmlFor="comment">Comment as {account?.name ?? "you"}</Label>
            <Textarea
              id="comment"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) postComment()
              }}
              placeholder="Write a comment. Markdown works: **bold**, `code`, lists, links. Agents on this ticket get notified."
            />
            <ComposerDrafts drafts={files.drafts} onRemove={files.remove} className="mb-0" />
            {block ? <BlockDraft block={block} onEdit={setBlock} onRemove={() => setBlock(null)} /> : null}
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1">
                <AttachButton onUpload={files.upload} onPick={files.pick} chosen={new Set(files.ready.map((file) => file.file_id))} />
                <BlockEditorButton block={block} onSave={setBlock} />
              </div>
              <Button variant="outline" size="sm" disabled={!canPost} onClick={postComment}>
                Comment
              </Button>
            </div>
          </div>
        </section>
      </div>

      {/* Only when there's something to show; without commits the details get the full width. */}
      {ticket.linked_commits?.length ? (
        <aside className="flex min-w-0 flex-col gap-3 border-t bg-muted/20 p-6 @3xl:border-t-0 @3xl:border-l">
          <h3 className="font-mono text-xs tracking-widest text-muted-foreground uppercase">
            Linked commits
          </h3>
          <ul className="flex flex-col gap-2">
            {ticket.linked_commits.map((commit) => {
              const url = commitUrl(commit)
              // The message first; the short id (full one on hover) and the line counts under it.
              const row = (
                <>
                  <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span className="truncate" title={commit.message}>
                      {commit.message || "No message"}
                    </span>
                    <span className="flex items-center gap-2 font-mono text-xs text-muted-foreground">
                      <code title={commit.sha}>{commit.sha.slice(0, 7)}</code>
                      <span className="text-green-600 dark:text-green-400">
                        +{commit.added}
                      </span>
                      <span className="text-red-600 dark:text-red-400">
                        -{commit.removed}
                      </span>
                    </span>
                  </span>
                </>
              )
              const rowClass =
                "flex items-center gap-3 rounded-lg border px-3 py-2 text-sm"
              return (
                <li key={commit.sha}>
                  {url ? (
                    <a
                      href={url}
                      target="_blank"
                      rel="noopener noreferrer"
                      title={
                        commit.repo
                          ? `Open on GitHub (${commit.repo})`
                          : "Find on GitHub"
                      }
                      className={cn(
                        rowClass,
                        "transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                      )}
                    >
                      {row}
                      <ExternalLinkIcon
                        aria-hidden
                        className="size-3.5 shrink-0 text-muted-foreground"
                      />
                    </a>
                  ) : (
                    <div className={rowClass}>{row}</div>
                  )}
                </li>
              )
            })}
          </ul>
        </aside>
      ) : null}

    </div>
  )
}

// The description reads as formatted text. Edit opens a text box with Save and Cancel, so nothing
// changes until you say so. Ctrl+Enter (or Cmd+Enter) saves; Esc cancels without closing the panel.
function DescriptionField({ value, onSave }: { value: string; onSave: (next: string) => void }) {
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(value)
  const save = () => {
    if (draft !== value) onSave(draft)
    setEditing(false)
  }
  const cancel = () => {
    setDraft(value)
    setEditing(false)
  }
  return (
    <section className="flex flex-col gap-2 px-6 pt-6" aria-label="Description">
      <div className="flex items-center justify-between gap-2">
        <Label htmlFor={editing ? "ticket-description" : undefined}>Description</Label>
        {!editing ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => {
              setDraft(value)
              setEditing(true)
            }}
          >
            <PencilIcon data-icon="inline-start" aria-hidden="true" />
            Edit
          </Button>
        ) : null}
      </div>
      {editing ? (
        <>
          <Textarea
            id="ticket-description"
            autoFocus
            className="min-h-32 resize-y"
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
                event.preventDefault()
                save()
              }
              if (event.key === "Escape") {
                event.preventDefault()
                event.stopPropagation()
                cancel()
              }
            }}
            placeholder="Add a description… Markdown works: **bold**, `code`, lists, links."
          />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" size="sm" onClick={cancel}>
              Cancel
            </Button>
            <Button type="button" variant="outline" size="sm" onClick={save}>
              Save
            </Button>
          </div>
        </>
      ) : value.trim() ? (
        <div className="text-sm">
          <MarkdownView markdown={value} lineBreaks />
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">No description yet.</p>
      )}
    </section>
  )
}
