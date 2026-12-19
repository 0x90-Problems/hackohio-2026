"use client"

import { useRef, useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { useRecordVisit } from "@/lib/recent"
import { AnimatePresence, LayoutGroup, motion } from "motion/react"
import { toast } from "sonner"
import {
  ArrowRightIcon,
  ChevronLeftIcon,
  EyeIcon,
  ChevronRightIcon,
  ExternalLinkIcon,
  Link2Icon,
  GripVerticalIcon,
  PencilIcon,
  PlusIcon,
  Trash2Icon,
} from "@/components/icons"

import { ACTOR_TYPES } from "@/shared/names"
import type { Category } from "@/lib/types"
import { CATEGORY_COLORS } from "@/lib/categories"
import { cn } from "@/lib/utils"
import { LiveActivity } from "@/components/board/live-activity"
import { useOrgPeople } from "@/lib/use-org-people"
import { NewTicketDialog } from "@/components/board/new-ticket-dialog"
import { TicketCard, cardCounts } from "@/components/board/ticket-card"
import { TicketPanelFromUrl, ticketHref, useOpenTicketKey } from "@/components/board/ticket-panel"
import { type Action, ActionsButton, RightClickActions } from "@/components/action-menu"
import type { Ticket } from "@/lib/types"
import { InlineEdit } from "@/components/inline-edit"
import { Badge } from "@/components/ui/badge"
import { useDragScroll } from "@/components/board/use-drag-scroll"
import {
  filterProjectTickets,
  ProjectViews,
  useProjectView,
  type ProjectFilters,
} from "@/components/board/project-views"
import { SearchCombobox } from "@/components/search-combobox"
import {
  CategoryDialog,
  ColorDot,
  DeleteCategoryDialog,
} from "@/components/board/category-dialogs"
import { projectKeyOf, useProjects } from "@/components/projects/projects-store"
import { resolvedFieldDefs, resolvedProjectLayout } from "@/lib/templates"
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbSeparator,
} from "@/components/ui/breadcrumb"
import { Button } from "@/components/ui/button"
import { ScrollArea, ScrollBar } from "@/components/ui/scroll-area"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { reviewersOf } from "@/lib/approval"

type Filter = "all" | "humans" | "agents"

// Which category dialog is open, if any
type Editing =
  | { kind: "create" }
  | { kind: "edit"; category: Category }
  | { kind: "delete"; category: Category }

// The drag payload type, so columns ignore anything else dropped on them
const TICKET_DRAG_TYPE = "application/x-nutshell-ticket"
const CATEGORY_DRAG_TYPE = "application/x-nutshell-category"

const newestFirst = <T extends { created_at: Date }>(a: T, b: T) =>
  b.created_at.getTime() - a.created_at.getTime()

// Shared timing so motion animations feel like the tw-animate-css ones
const SPRING = { type: "spring", stiffness: 400, damping: 32 } as const

export function BoardView({ projectKey }: { projectKey: string }) {
  const store = useProjects()
  const router = useRouter()
  const project = store.projects.find((p) => p.key === projectKey)
  useRecordVisit(project ? { kind: "project", id: projectKey, title: project.name, href: `/projects/${projectKey}/board`, detail: projectKey } : null)
  useRecordVisit(project ? { kind: "project", id: projectKey, title: project.name, href: `/projects/${projectKey}/board`, detail: projectKey } : null)
  const categories = store.categoriesOf(projectKey)
  const tickets = store.tickets.filter(
    (t) => projectKeyOf(t.key) === projectKey
  )
  const activity = store.activity.filter(
    (e) => projectKeyOf(e.ticket_key) === projectKey
  )

  // Shared with you to view: no new tickets, moves or edits (the board refuses them too).
  const viewOnly = project?.my_role === "viewer"
  const layout = project ? resolvedProjectLayout(project) : undefined
  // Picked in the left navigation's project section.
  const view = useProjectView(projectKey, layout)
  const [filters, setFilters] = useState<ProjectFilters>({ owner: "" })
  // The org's people, for the owner filter, Person fields and ticket search. You're always in it.
  const people = useOrgPeople()
  const [filter, setFilter] = useState<Filter>("all")
  const [editing, setEditing] = useState<Editing | null>(null)
  // Column a card is being dragged over, and the card being dragged
  const [dropTarget, setDropTarget] = useState<string | null>(null)
  const [dragging, setDragging] = useState<string | null>(null)
  // Dragging a card near an edge scrolls the columns (and the page) toward it.
  const columnsArea = useRef<HTMLDivElement>(null)
  useDragScroll(columnsArea)
  const openKey = useOpenTicketKey()

  if (!project) {
    return (
      <main className="mx-auto flex max-w-md flex-col items-center gap-4 px-4 py-24 text-center">
        <h1 className="text-2xl font-semibold">No project “{projectKey}”</h1>
        <p className="text-muted-foreground">
          This project was deleted, or it is not on the board.
        </p>
        <Button asChild>
          <Link href="/projects">See all projects</Link>
        </Button>
      </main>
    )
  }

  // What you can do with a card: right-click it. Viewers can open it and copy its link.
  const ticketActions = (ticket: Ticket): Action[] => allTicketActions(ticket).filter((action) => !viewOnly || action.key === "open" || action.key === "copy")
  const allTicketActions = (ticket: Ticket): Action[] => [
    { key: "open", label: "Open", icon: ExternalLinkIcon, onSelect: () => router.push(ticketHref(ticket.key), { scroll: false }) },
    {
      key: "move",
      label: "Move to",
      icon: ArrowRightIcon,
      items: categories
        .filter((category) => category.slug !== ticket.status)
        .map((category) => ({ key: category.slug, label: category.name, onSelect: () => store.moveTicket(ticket.key, category.slug) })),
    },
    {
      key: "copy",
      label: "Copy link",
      icon: Link2Icon,
      onSelect: () =>
        void navigator.clipboard
          .writeText(new URL(ticketHref(ticket.key), window.location.origin).toString())
          .then(() => toast.success(`Copied the link to ${ticket.key}`), () => toast.error("Couldn't copy the link")),
    },
    {
      key: "delete",
      label: "Delete…",
      icon: Trash2Icon,
      destructive: true,
      separatorBefore: true,
      // Same question as the card's own delete button.
      onSelect: () => {
        if (window.confirm(`Delete ${ticket.key}? Only this card is removed.`)) void store.deleteTicket(ticket.key)
      },
    },
  ]
  // A column's ⋯ menu and its right-click menu.
  const columnActions = (category: Category, index: number): Action[] => viewOnly ? [] : [
    { key: "edit", label: "Rename or recolor", icon: PencilIcon, onSelect: () => setEditing({ kind: "edit", category }) },
    { key: "left", label: "Move left", icon: ChevronLeftIcon, disabled: index === 0, onSelect: () => store.moveCategory(projectKey, category.slug, index - 1) },
    { key: "right", label: "Move right", icon: ChevronRightIcon, disabled: index === categories.length - 1, onSelect: () => store.moveCategory(projectKey, category.slug, index + 1) },
    { key: "delete", label: "Delete category", icon: Trash2Icon, destructive: true, separatorBefore: true, disabled: categories.length === 1, onSelect: () => setEditing({ kind: "delete", category }) },
  ]

  // Every tag used on this board, offered as suggestions when tagging
  const tagSuggestions = store.tagsOf(projectKey)
  const counts = cardCounts(store.comments)

  const visible = filterProjectTickets(
    tickets.filter(
      (t) =>
        filter === "all" ||
        (filter === "humans" && t.created_by.type === ACTOR_TYPES.HUMAN) ||
        (filter === "agents" && t.created_by.type === ACTOR_TYPES.AGENT)
    ),
    filters
  )

  return (
    // The board and, while a ticket is open, its panel on the right.
    <div className="flex min-w-0 overflow-x-clip">
    <main className="mx-auto grid min-w-0 max-w-screen-2xl flex-1 grid-cols-[minmax(0,1fr)] gap-6 px-4 py-6">
      <div className="flex min-w-0 flex-col gap-5">
        {/* Title row */}
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="flex flex-col gap-1">
            <Breadcrumb>
              <BreadcrumbList className="font-mono text-xs tracking-widest uppercase">
                <BreadcrumbItem>
                  <BreadcrumbLink href="/teams">{project.team}</BreadcrumbLink>
                </BreadcrumbItem>
                <BreadcrumbSeparator>·</BreadcrumbSeparator>
                <BreadcrumbItem>
                  <BreadcrumbLink href="/projects">Projects</BreadcrumbLink>
                </BreadcrumbItem>
              </BreadcrumbList>
            </Breadcrumb>
            {/* Switching projects and the project's settings live in the left navigation. */}
            <h1 className="flex min-w-0 items-center gap-2 text-3xl font-semibold tracking-tight">
              <InlineEdit value={project.name} label="project name" maxLength={80} wrap canEdit={(project.my_role ?? "manager") === "manager"} onSave={(name) => void store.renameProject(projectKey, name)} />
              {project.archived ? (
                <span className="text-base font-normal text-muted-foreground">Archived</span>
              ) : null}
            </h1>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            {/* Find a ticket by id, title or tag; grouped by column */}
            <SearchCombobox
              label="Search tickets…"
              searchPlaceholder="Ticket id, title or tag"
              emptyText="No ticket found."
              className="w-56"
              groups={categories.map((c) => ({
                heading: c.name,
                items: tickets
                  .filter((t) => t.status === c.slug)
                  .sort(newestFirst)
                  .map((t) => ({
                    value: [
                      t.key,
                      t.title,
                      people.find((user) => user._id === (t.created_by.type === ACTOR_TYPES.AGENT ? t.created_by.acting_for : t.created_by.id))?.name,
                      ...reviewersOf(t).map((id) => people.find((user) => user._id === id)?.name),
                    ].filter((item): item is string => Boolean(item)).join(" "),
                    keywords: [
                      t.title,
                      ...(t.tags ?? []),
                      people.find((user) => user._id === (t.created_by.type === ACTOR_TYPES.AGENT ? t.created_by.acting_for : t.created_by.id))?.name,
                      ...reviewersOf(t).map((id) => people.find((user) => user._id === id)?.name),
                    ].filter((item): item is string => Boolean(item)),
                    label: (
                      <>
                        <span className="shrink-0 font-mono text-xs text-muted-foreground">
                          {t.key}
                        </span>
                        <span className="truncate">{t.title}</span>
                      </>
                    ),
                    onSelect: () =>
                      router.push(ticketHref(t.key), { scroll: false }),
                  })),
              }))}
            />
            <ToggleGroup
              type="single"
              variant="outline"
              value={filter}
              onValueChange={(v) => v && setFilter(v as Filter)}
              aria-label="Show tickets made by"
            >
              <ToggleGroupItem value="all">All</ToggleGroupItem>
              <ToggleGroupItem value="humans">Humans</ToggleGroupItem>
              <ToggleGroupItem value="agents">Agents</ToggleGroupItem>
            </ToggleGroup>
            {viewOnly ? (
              <Badge variant="outline" title="It was shared with you to view. Ask one of its managers for edit access.">
                <EyeIcon aria-hidden="true" /> View only
              </Badge>
            ) : (
              <>
                <Button
                  variant="outline"
                  onClick={() => setEditing({ kind: "create" })}
                >
                  <PlusIcon data-icon="inline-start" aria-hidden="true" />
                  New category
                </Button>
                <NewTicketDialog
                  categories={categories}
                  tagSuggestions={tagSuggestions}
                  onCreate={(input) => void store.createTicket(projectKey, input).catch(() => {})}
                />
              </>
            )}
          </div>
        </div>

        <ProjectViews
          tickets={tickets}
          categories={categories}
          fields={resolvedFieldDefs(project)}
          owners={people}
          view={view}
          filters={filters}
          onFiltersChange={setFilters}
          onOpenTicket={(ticket) =>
            router.push(ticketHref(ticket.key), { scroll: false })
          }
          onDueDateChange={store.setDueDate}
          onDatesChange={store.setTicketDates}
          onMoveCategory={(slug, index) => store.moveCategory(projectKey, slug, index)}
          onRenameCategory={(slug, name) => {
            const category = categories.find((item) => item.slug === slug)
            if (category) store.updateCategory(projectKey, slug, { name, color: category.color })
          }}
          onDelete={store.deleteTicket}
          onFieldsChange={(fields) => store.setProjectFields(projectKey, fields)}
          onFieldValue={store.setTicketField}
          changelog={
            <LiveActivity
              events={activity}
              newIds={store.newEventIds}
              categories={categories}
              tickets={tickets}
            />
          }
        />

        {/* Kanban columns exist only on the board view. A table project does not mount them. */}
        {view === "board" && (
        <div ref={columnsArea}>
        <ScrollArea className="w-full pb-3">
          <LayoutGroup id={projectKey}>
            <div className="flex gap-4">
              <AnimatePresence initial={false} mode="popLayout">
                {categories.map((category, index) => {
                  const columnTickets = visible
                    .filter((t) => t.status === category.slug)
                    .sort(newestFirst)
                  const total = tickets.filter(
                    (t) => t.status === category.slug
                  ).length
                  const isTarget = dropTarget === category.slug
                  return (
                    // Columns fade up one after another on load, and slide in/out
                    // when added or deleted
                    <motion.div
                      key={category.slug}
                      layout
                      initial={{ opacity: 0, y: 12 }}
                      animate={{
                        opacity: 1,
                        y: 0,
                        scale: isTarget ? 1.015 : 1,
                      }}
                      exit={{
                        opacity: 0,
                        scale: 0.9,
                        transition: { duration: 0.15 },
                      }}
                      transition={{
                        ...SPRING,
                        delay: dragging ? 0 : index * 0.04,
                      }}
                      className="w-72 shrink-0"
                    >
                      <section
                        aria-label={category.name}
                        onDragOver={(e) => {
                          if (e.dataTransfer.types.includes(CATEGORY_DRAG_TYPE)) {
                            e.preventDefault()
                            e.dataTransfer.dropEffect = "move"
                            setDropTarget(category.slug)
                            return
                          }
                          if (!e.dataTransfer.types.includes(TICKET_DRAG_TYPE))
                            return
                          e.preventDefault()
                          e.dataTransfer.dropEffect = "move"
                          setDropTarget(category.slug)
                        }}
                        onDragLeave={(e) => {
                          // Ignore leaving into a child element of this column
                          if (
                            !e.currentTarget.contains(e.relatedTarget as Node)
                          )
                            setDropTarget(null)
                        }}
                        onDrop={(e) => {
                          const column = e.dataTransfer.getData(CATEGORY_DRAG_TYPE)
                          const key = e.dataTransfer.getData(TICKET_DRAG_TYPE)
                          setDropTarget(null)
                          if (column) store.moveCategory(projectKey, column, index)
                          else if (key) store.moveTicket(key, category.slug)
                        }}
                        className={cn(
                          "flex min-h-96 flex-col gap-3 rounded-xl p-3 transition-shadow duration-150",
                          CATEGORY_COLORS[category.color].column,
                          isTarget && "shadow-lg ring-2 ring-foreground/40"
                        )}
                      >
                        <RightClickActions actions={columnActions(category, index)}>
                        <h2 className="flex items-center gap-2 px-1 text-sm font-semibold">
                          {/* Drag the grip to reorder columns; arrow keys move it too. */}
                          <button
                            type="button"
                            draggable={!viewOnly}
                            disabled={viewOnly}
                            aria-label={`Reorder ${category.name} (arrow keys move it)`}
                            title="Drag to reorder"
                            onDragStart={(e) => {
                              e.dataTransfer.setData(CATEGORY_DRAG_TYPE, category.slug)
                              e.dataTransfer.effectAllowed = "move"
                            }}
                            onKeyDown={(e) => {
                              if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
                                e.preventDefault()
                                store.moveCategory(projectKey, category.slug, index + (e.key === "ArrowLeft" ? -1 : 1))
                              }
                            }}
                            className="-ml-1 cursor-grab rounded-sm text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none active:cursor-grabbing"
                          >
                            <GripVerticalIcon className="size-4" aria-hidden="true" />
                          </button>
                          <ColorDot color={category.color} />
                          <InlineEdit
                            value={category.name}
                            label={`section ${category.name}`}
                            maxLength={60}
                            className="min-w-0 flex-1"
                            canEdit={!viewOnly}
                            onSave={(name) => store.updateCategory(projectKey, category.slug, { name, color: category.color })}
                          />
                          {/* The count rolls to its new value */}
                          <AnimatePresence mode="popLayout" initial={false}>
                            <motion.span
                              key={columnTickets.length}
                              initial={{ y: -8, opacity: 0 }}
                              animate={{ y: 0, opacity: 1 }}
                              exit={{ y: 8, opacity: 0 }}
                              transition={{ duration: 0.15 }}
                              className="text-muted-foreground tabular-nums"
                            >
                              {columnTickets.length}
                            </motion.span>
                          </AnimatePresence>
                          <ActionsButton label={`Options for ${category.name}`} actions={columnActions(category, index)} className="size-6" />
                        </h2>
                        </RightClickActions>
                        {columnTickets.map((ticket) => {
                          const isNew = store.newTicketKeys.has(ticket.key)
                          return (
                            // layoutId lets the card glide to its new column when it moves.
                            // New tickets pop in; existing ones only animate their position.
                            <motion.div
                              key={ticket.key}
                              layoutId={ticket.key}
                              layout="position"
                              initial={
                                isNew
                                  ? { opacity: 0, scale: 0.85, y: -8 }
                                  : false
                              }
                              animate={{
                                opacity: dragging === ticket.key ? 0.4 : 1,
                                scale: dragging === ticket.key ? 0.97 : 1,
                                y: 0,
                              }}
                              transition={SPRING}
                            >
                              {/* Plain div for native drag and drop; motion uses its own drag props */}
                              <RightClickActions actions={ticketActions(ticket)}>
                              <div
                                draggable={!viewOnly}
                                onDragStart={(e) => {
                                  e.dataTransfer.setData(
                                    TICKET_DRAG_TYPE,
                                    ticket.key
                                  )
                                  e.dataTransfer.effectAllowed = "move"
                                  setDragging(ticket.key)
                                }}
                                onDragEnd={() => {
                                  setDropTarget(null)
                                  setDragging(null)
                                }}
                                className="cursor-grab active:cursor-grabbing"
                              >
                                <TicketCard ticket={ticket} isNew={isNew} onDelete={viewOnly ? undefined : store.deleteTicket} counts={counts.get(ticket.key)} open={ticket.key === openKey} />
                              </div>
                              </RightClickActions>
                            </motion.div>
                          )
                        })}
                        {total === 0 && (
                          <motion.p
                            initial={{ opacity: 0 }}
                            animate={{ opacity: 1 }}
                            className="rounded-lg border border-dashed p-4 text-center text-xs text-muted-foreground"
                          >
                            Drag tickets here
                          </motion.p>
                        )}
                      </section>
                    </motion.div>
                  )
                })}
                <motion.button
                  key="add-category"
                  layout
                  type="button"
                  onClick={() => setEditing({ kind: "create" })}
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  whileHover={{ scale: 1.02 }}
                  whileTap={{ scale: 0.98 }}
                  transition={SPRING}
                  className="flex min-h-96 w-56 shrink-0 flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed text-sm text-muted-foreground transition-colors hover:border-foreground/30 hover:text-foreground"
                >
                  <PlusIcon className="size-5" aria-hidden="true" />
                  Add category
                </motion.button>
              </AnimatePresence>
            </div>
          </LayoutGroup>
          <ScrollBar orientation="horizontal" />
        </ScrollArea>
        </div>
        )}
      </div>

      {editing?.kind === "create" && (
        <CategoryDialog
          onSave={(input) => store.createCategory(projectKey, input)}
          onClose={() => setEditing(null)}
        />
      )}
      {editing?.kind === "edit" && (
        <CategoryDialog
          category={editing.category}
          onSave={(changes) =>
            store.updateCategory(projectKey, editing.category.slug, changes)
          }
          onClose={() => setEditing(null)}
        />
      )}
      {editing?.kind === "delete" && (
        <DeleteCategoryDialog
          category={editing.category}
          others={categories.filter((c) => c.slug !== editing.category.slug)}
          ticketCount={
            tickets.filter((t) => t.status === editing.category.slug).length
          }
          onDelete={(moveTo) =>
            store.deleteCategory(projectKey, editing.category.slug, moveTo)
          }
          onClose={() => setEditing(null)}
        />
      )}
    </main>

    <TicketPanelFromUrl
      projectKey={projectKey}
      viewOnly={viewOnly}
      tickets={tickets}
      categories={categories}
      tagSuggestions={tagSuggestions}
      comments={store.comments}
      events={activity}
      newCommentIds={store.newCommentIds}
      onComment={(ticketKey, body, attachments, ui) => store.comment(ticketKey, body, { attachments, ui })}
      onMove={store.moveTicket}
      onTagsChange={store.setTags}
      onDescriptionChange={store.setDescription}
      onTitleChange={store.setTitle}
      onColorChange={store.setTicketColor}
      onDueDateChange={store.setDueDate}
      onStartDateChange={store.setStartDate}
      onReviewersChange={store.setReviewers}
      onDelete={store.deleteTicket}
    />
    </div>
  )
}
