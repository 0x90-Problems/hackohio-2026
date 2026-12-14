"use client"

import { parseFieldDefs, type FieldDef } from "@/lib/table-fields"
import { createContext, useContext, useEffect, useRef, useState } from "react"
import { MotionConfig } from "motion/react"
import { toast } from "sonner"

import { ACTOR_TYPES, APPROVAL_MODES, EVENT_ACTIONS, TICKET_STATUS, type ApprovalMode } from "@/shared/names"
import type {
  Actor,
  Agent,
  Category,
  Comment,
  CommentAttachment,
  Event,
  Project,
  Ticket,
} from "@/lib/types"
import { useAuthUser } from "@/components/auth/auth-gate"
import {
  CURRENT_USER_ID,
  projectKeyOf,
} from "@/lib/mock-data"
import {
  approveTicketRecord,
  loadBoard,
  removeProject,
  removeTicketRecord,
  saveComment,
  saveEvent,
  saveProject,
  saveProjectApproval,
  saveProjectName,
  saveProjectArchived,
  saveProjectColumns,
  saveProjectFields,
  saveTicketFields,
  saveProjectTeam,
  saveTicket,
  saveTicketQuiet,
  saveTicketStatus,
  sendBackTicketRecord,
} from "@/lib/board-db"
import { readSession } from "@/lib/board-auth"
import { boardContextHeaders } from "@/lib/team-choice"
import { readStorage } from "@/lib/local-store"
import {
  DEFAULT_CATEGORIES,
  categoryName,
  makeSlug,
  type CategoryColor,
} from "@/lib/categories"
import { eventId } from "@/lib/format"
import { refreshedProjects } from "@/lib/project-refresh"
import {
  resolvedFieldDefs,
  resolvedProjectFields,
  resolvedProjectLayout,
  templateCategories,
  type ProjectTemplate,
} from "@/lib/templates"
import { commentId } from "@/components/board/ticket-panel"
import type { A2uiBlock } from "@/lib/a2ui-block"
import { mergeServerComments } from "@/lib/comment-echo"

// CLW-05 -> CLW
export { projectKeyOf }

const newestFirst = <T extends { created_at: Date }>(a: T, b: T) =>
  b.created_at.getTime() - a.created_at.getTime()

// Wait until typing pauses before writing the description. A burst of
// keystrokes stays one save and one change-history version.
const DESCRIPTION_PAUSE_MS = 700

function reportDescriptionSave(error: unknown) {
  toast.error("Couldn't save to the database", {
    description: error instanceof Error ? error.message : undefined,
  })
}

const BOARD_KEY = "buck2.board"

// A waiting close and its approval, as one comparable string (refresh only redraws on a change).
function approvalStamp(ticket: Ticket) {
  const request = ticket.approval_request
  return [
    request ? `${request.by.id}:${request.at.getTime()}:${request.to}` : "",
    ticket.approved_by?.id ?? "",
    ticket.approved_at?.getTime() ?? "",
  ].join("|")
}

// The ticket with the board's approval fields (waiting close, who approved) in place of its own.
function withApprovalOf(ticket: Ticket, source: Ticket): Ticket {
  const next = { ...ticket }
  delete next.approval_request
  delete next.approved_by
  delete next.approved_at
  if (source.approval_request) next.approval_request = source.approval_request
  if (source.approved_by) next.approved_by = source.approved_by
  if (source.approved_at) next.approved_at = source.approved_at
  return next
}

// Older saved projects stored the template id and dropped layout and fields.
function withTemplateShape(project: Project): Project {
  return {
    ...project,
    layout: resolvedProjectLayout(project),
    fields: resolvedProjectFields(project),
  }
}

type BoardSnapshot = {
  projects: Project[]
  tickets: Ticket[]
  activity: Event[]
  comments: Comment[]
}

// Holds every project's board in one place, so moves, categories and tags
// survive switching pages. Mounted once in app/layout.tsx. A reload reads
// projects, tickets, comments, and events back from MongoDB.
function useProjectsState() {
  const account = useAuthUser()
  const [ready, setReady] = useState(false)
  // Empty until DocDB load — mock CLW/PIT/ST must not appear after a wipe.
  const [projects, setProjects] = useState<Project[]>([])
  const [tickets, setTicketsState] = useState<Ticket[]>([])
  // Always-current copy, so several actions in a row (like the assistant
  // creating two tickets at once) see each other's changes.
  const ticketsRef = useRef(tickets)
  const gone = useRef(new Set<string>())
  function setTickets(update: (current: Ticket[]) => Ticket[]) {
    ticketsRef.current = update(ticketsRef.current)
    setTicketsState(ticketsRef.current)
  }
  // Description text before this typing burst. One in-flight save per ticket.
  const descriptionBaseline = useRef(new Map<string, string>())
  const descriptionTimers = useRef(new Map<string, number>())
  const descriptionChain = useRef(new Map<string, Promise<void>>())
  const [activity, setActivity] = useState<Event[]>([])
  const [comments, setComments] = useState<Comment[]>([])
  // Every agent saved in MongoDB, from the same load as the board
  const [boardAgents, setBoardAgents] = useState<Agent[]>([])
  // Remember what arrived after the page loaded, so only those animate in.
  const [newEventIds, setNewEventIds] = useState<Set<string>>(new Set())
  const [newTicketKeys, setNewTicketKeys] = useState<Set<string>>(new Set())
  const [newCommentIds, setNewCommentIds] = useState<Set<string>>(new Set())
  const [newProjectKeys, setNewProjectKeys] = useState<Set<string>>(new Set())
  // A refresh that began before a project save finished could undo it on screen.
  const projectSaves = useRef({ pending: 0, finished: 0 })
  // Ticket creates still on their way to the board, so a double click makes one ticket
  const creates = useRef(new Map<string, Promise<string>>())
  function trackedProjectSave<T>(save: () => Promise<T>) {
    projectSaves.current.pending++
    return save().finally(() => {
      projectSaves.current.pending--
      projectSaves.current.finished++
    })
  }

  // Each new action is at least 1ms after the last, so list keys stay unique.
  const clock = useRef(Date.now())
  const now = () => new Date((clock.current = Math.max(Date.now(), clock.current + 1)))
  const me: Actor = { type: ACTOR_TYPES.HUMAN, id: account?._id ?? CURRENT_USER_ID }

  // Reload when dylan (or anyone) signs in — provider stays mounted across /login → /.
  const sessionId = account?._id ?? null

  useEffect(() => {
    let cancelled = false
    async function restore() {
      // Wait for a session before hitting the DocDB-backed board API.
      if (!readSession()?.secret) {
        if (!cancelled) setReady(true)
        return
      }
      const remote = await loadBoard()
      if (cancelled) return
      const local = readStorage<BoardSnapshot>(BOARD_KEY)
      // Signed-in load is source of truth: a wiped DocDB stays empty in the UI.
      // Local-only extras can still merge onto a non-empty remote board.
      const projects = [...remote.projects]
      const tickets = [...remote.tickets]
      const comments = [...remote.comments]
      const activity = [...remote.events].sort(newestFirst)
      const knownProjects = new Set(remote.projects.map((project) => project.key))
      const knownComments = new Set(remote.comments.map((comment) => `${comment.ticket_key}:${comment.created_at.toISOString()}`))
      const knownEvents = new Set(remote.events.map((event) => `${event.action}:${event.ticket_key}:${event.created_at.toISOString()}`))
      // Do not seed mock/local data into DocDB when remote is empty — empty means empty.
      if (remote.projects.length > 0 && local) {
        local.projects.filter((project) => !knownProjects.has(project.key)).forEach(saveProject)
        // Local-only tickets were never created on the API (their save failed), so
        // PATCHing them only 404s. Drop them; the API is the source of truth for tickets.
        local.comments
          .filter((comment) => !knownComments.has(`${comment.ticket_key}:${comment.created_at.toISOString()}`))
          .forEach(saveComment)
        local.activity
          .filter((event) => !knownEvents.has(`${event.action}:${event.ticket_key}:${event.created_at.toISOString()}`))
          .forEach(saveEvent)
        const extraProjects = local.projects.filter((project) => !knownProjects.has(project.key))
        const extraComments = local.comments.filter(
          (comment) => !knownComments.has(`${comment.ticket_key}:${comment.created_at.toISOString()}`)
        )
        const extraEvents = local.activity.filter(
          (event) => !knownEvents.has(`${event.action}:${event.ticket_key}:${event.created_at.toISOString()}`)
        )
        projects.push(...extraProjects)
        comments.push(...extraComments)
        activity.unshift(...extraEvents)
      }
      ticketsRef.current = tickets
      setProjects(projects.map(withTemplateShape))
      setTicketsState(tickets)
      setComments(comments)
      setActivity(activity)
      setBoardAgents(remote.agents ?? [])
      const latest = Math.max(
        0,
        ...projects.map((item) => item.created_at.getTime()),
        ...tickets.map((item) => item.created_at.getTime()),
        ...activity.map((item) => item.created_at.getTime()),
        ...comments.map((item) => item.created_at.getTime())
      )
      if (latest > clock.current) clock.current = latest
      localStorage.removeItem(BOARD_KEY)
    }
    restore()
      .catch(() => {
        ticketsRef.current = []
        setProjects([])
        setTicketsState([])
        setComments([])
        setActivity([])
        setBoardAgents([])
        if (readSession()?.secret) toast.error("Couldn't load the board from the database")
      })
      .finally(() => {
        if (!cancelled) setReady(true)
      })
    return () => {
      cancelled = true
    }
  }, [sessionId])

  useEffect(() => {
    if (!ready) return
    let cancelled = false
    async function refresh() {
      try {
        const savesBefore = projectSaves.current.finished
        const savingBefore = projectSaves.current.pending
        const remote = await loadBoard()
        if (cancelled) return
        const upToDate = savingBefore === 0 && projectSaves.current.pending === 0 && projectSaves.current.finished === savesBefore
        setProjects((current) => {
          const refreshed = upToDate ? refreshedProjects(current, remote.projects) : current
          const known = new Set(refreshed.map((project) => project.key))
          const added = remote.projects.filter((project) => !known.has(project.key) && !gone.current.has(project.key)).map(withTemplateShape)
          return added.length > 0 ? [...refreshed, ...added] : refreshed
        })
        setTickets((current) => {
          const visible = current.filter((ticket) => !gone.current.has(ticket.key))
          const known = new Set(visible.map((ticket) => ticket.key))
          let changed = visible.length !== current.length
          const next = visible.map((ticket) => {
            const incoming = remote.tickets.find((item) => item.key === ticket.key)
            if (!incoming) return ticket
            const linked = [...(ticket.linked_commits ?? [])]
            const seen = new Set(linked.map((commit) => commit.sha))
            for (const commit of incoming.linked_commits ?? []) {
              if (seen.has(commit.sha)) continue
              linked.push(commit)
              seen.add(commit.sha)
            }
            const createdBy = ticket.created_by.name ? ticket.created_by : incoming.created_by
            const same =
              incoming.status === ticket.status &&
              incoming.title === ticket.title &&
              linked.length === (ticket.linked_commits?.length ?? 0) &&
              createdBy === ticket.created_by &&
              approvalStamp(incoming) === approvalStamp(ticket)
            if (same) return ticket
            changed = true
            return withApprovalOf({ ...ticket, title: incoming.title, status: incoming.status, linked_commits: linked, created_by: createdBy }, incoming)
          })
          for (const incoming of remote.tickets) {
            if (gone.current.has(incoming.key) || known.has(incoming.key)) continue
            changed = true
            next.push(incoming)
          }
          return changed ? next : current
        })
        setComments((current) => {
          const kept = current.filter((comment) => !gone.current.has(comment.ticket_key))
          // The board's copy of a comment replaces its local echo, so it shows once.
          return mergeServerComments(
            kept.length !== current.length ? kept : current,
            remote.comments.filter((comment) => !gone.current.has(comment.ticket_key)),
          )
        })
        setActivity((current) => {
          const known = new Set(current.map(activityKey))
          const added = remote.events.filter(
            (event) => !gone.current.has(event.ticket_key) && !known.has(activityKey(event)),
          )
          // Each server event replaces at most one local echo of the same change, so a
          // move or comment shows once instead of once per clock.
          const unconfirmed = new Set(added)
          const kept = current.filter((event) => {
            if (gone.current.has(event.ticket_key)) return false
            if (!event.local) return true
            const match = [...unconfirmed].find((server) => confirmsEcho(event, server))
            if (!match) return true
            unconfirmed.delete(match)
            return false
          })
          return added.length > 0 || kept.length !== current.length ? [...added, ...kept].sort(newestFirst) : current
        })
      } catch {
        // Keep the last board that loaded.
      }
    }
    const timer = setInterval(() => void refresh(), 4000)
    const onFocus = () => void refresh()
    window.addEventListener("focus", onFocus)
    return () => {
      cancelled = true
      clearInterval(timer)
      window.removeEventListener("focus", onFocus)
    }
  }, [ready])

  // Each project keeps its own columns (projects.categories in the schema)
  // In display order (a drag reorders by rewriting `order`).
  const categoriesOf = (projectKey: string) =>
    [...(projects.find((p) => p.key === projectKey)?.categories ?? DEFAULT_CATEGORIES)].sort((a, b) => a.order - b.order)
  const categoriesOfTicket = (ticketKey: string) =>
    categoriesOf(projectKeyOf(ticketKey))

  // Saves go one at a time, so quick moves can't reach the board out of order.
  const columnSaves = useRef<Promise<void>>(Promise.resolve())

  function setProjectCategories(
    projectKey: string,
    update: (current: Category[]) => Category[],
    removal?: { moveTo: string; undo: () => void }
  ) {
    const project = projects.find((p) => p.key === projectKey)
    if (!project) return
    const categories = update(project.categories)
    if (categories === project.categories) return
    const setCategories = (value: Category[]) =>
      setProjects((all) => all.map((p) => (p.key === projectKey ? { ...p, categories: value } : p)))
    setCategories(categories)
    columnSaves.current = trackedProjectSave(() =>
      columnSaves.current
        .then(() => saveProjectColumns(projectKey, [...categories].sort((a, b) => a.order - b.order), removal?.moveTo))
        .catch((error: unknown) => {
          setCategories(project.categories)
          removal?.undo()
          toast.error("Couldn't save the change to the columns", {
            description: error instanceof Error ? error.message : undefined,
          })
        })
    )
  }

  function addComment(comment: Comment) {
    setComments((current) => [...current, comment])
    setNewCommentIds((ids) => new Set(ids).add(commentId(comment)))
    saveComment(comment)
  }

  // Fills in project_key from the ticket id
  function addEvent(input: Omit<Event, "project_key">) {
    const event: Event = {
      ...input,
      project_key: projectKeyOf(input.ticket_key),
      local: true,
    }
    setActivity((current) => [event, ...current])
    setNewEventIds((ids) => new Set(ids).add(eventId(event)))
    saveEvent(event)
  }

  function setStatus(
    ticketKey: string,
    status: string,
    changes: Partial<Ticket> = {}
  ) {
    setTickets((current) =>
      current.map((t) =>
        t.key === ticketKey ? { ...t, ...changes, status } : t
      )
    )
    const updated = ticketsRef.current.find((ticket) => ticket.key === ticketKey)
    if (updated) void saveTicketStatus(updated).then((saved) => keepBoardCopy(saved, status), reportSave)
  }

  // After a move: the board may have held a close for approval instead of making it.
  function keepBoardCopy(saved: Ticket, asked: string) {
    setTickets((current) =>
      current.map((ticket) => (ticket.key === saved.key ? withApprovalOf({ ...ticket, status: saved.status }, saved) : ticket))
    )
    if (saved.status !== asked && saved.approval_request?.to === asked) {
      toast(`${saved.key} is waiting for approval`, {
        description: "This project wants another member to approve each close.",
      })
    }
  }

  function reportSave(error: unknown) {
    toast.error("Couldn't save to the database", {
      description: error instanceof Error ? error.message : undefined,
    })
  }

  // A close in a project where everyone needs approval: ask instead of moving.
  function askToClose(ticket: Ticket, to: string, actor: Actor) {
    if (ticket.approval_request?.to === to) {
      toast(`${ticket.key} is already waiting for approval`)
      return
    }
    const asked = { by: actor, at: now(), from: ticket.status, to }
    setTickets((current) => current.map((item) => (item.key === ticket.key ? { ...item, approval_request: asked } : item)))
    addEvent({
      action: EVENT_ACTIONS.APPROVAL_REQUESTED,
      ticket_key: ticket.key,
      actor,
      details: { from: ticket.status, to },
      created_at: asked.at,
    })
    void saveTicketStatus({ ...ticket, status: to }).then((saved) => keepBoardCopy(saved, to), reportSave)
  }

  // Approve a waiting close. Throws with the board's message, so the modal can show it.
  async function approveClose(ticketKey: string) {
    const saved = await approveTicketRecord(ticketKey)
    setTickets((current) =>
      current.map((ticket) => (ticket.key === ticketKey ? withApprovalOf({ ...ticket, status: saved.status }, saved) : ticket))
    )
    addEvent({
      action: EVENT_ACTIONS.TICKET_APPROVED,
      ticket_key: ticketKey,
      actor: me,
      details: { to: saved.status },
      created_at: now(),
    })
    toast.success(`Approved ${ticketKey}`, {
      description: `Moved to ${categoryName(saved.status, categoriesOfTicket(ticketKey))}`,
    })
  }

  // Send a waiting close back (or withdraw your own). The ticket stays where it is.
  async function sendBackClose(ticketKey: string, reason: string) {
    const saved = await sendBackTicketRecord(ticketKey, reason)
    setTickets((current) =>
      current.map((ticket) => (ticket.key === ticketKey ? withApprovalOf({ ...ticket, status: saved.status }, saved) : ticket))
    )
    addEvent({
      action: EVENT_ACTIONS.APPROVAL_SENT_BACK,
      ticket_key: ticketKey,
      actor: me,
      ...(reason ? { details: { body: reason } } : {}),
      created_at: now(),
    })
    toast.success(`Sent ${ticketKey} back`)
  }

  // A project's name; put back if the board refuses (only team managers and org admins may).
  async function renameProject(key: string, raw: string) {
    const project = projects.find((item) => item.key === key)
    const name = raw.trim()
    if (!project || !name || name === project.name) return
    const setName = (value: string) => setProjects((current) => current.map((item) => (item.key === key ? { ...item, name: value } : item)))
    setName(name)
    try {
      await trackedProjectSave(() => saveProjectName(key, name))
      toast.success(`Renamed to ${name}`)
    } catch (error) {
      setName(project.name)
      toast.error("Couldn't rename the project", { description: error instanceof Error ? error.message : undefined })
    }
  }

  async function setProjectApproval(key: string, approval: ApprovalMode) {
    const project = projects.find((item) => item.key === key)
    if (!project || project.approval === approval) return
    const setApproval = (value: ApprovalMode | undefined) =>
      setProjects((current) => current.map((item) => (item.key === key ? { ...item, approval: value } : item)))
    setApproval(approval)
    try {
      await trackedProjectSave(() => saveProjectApproval(key, approval))
    } catch (error) {
      setApproval(project.approval)
      throw error
    }
  }

  // Every tag used on a project's tickets, plus its template's starter tags
  const tagsOf = (projectKey: string) =>
    [
      ...new Set([
        ...(projects.find((p) => p.key === projectKey)?.starter_tags ?? []),
        ...tickets
          .filter((t) => projectKeyOf(t.key) === projectKey)
          .flatMap((t) => t.tags ?? []),
      ]),
    ].sort()

  function createProject({
    template,
    ...input
  }: {
    name: string
    key: string
    description?: string
    team: string
    template: ProjectTemplate
  }) {
    const project: Project = {
      ...input,
      template: template.id,
      layout: template.layout,
      fields: [...template.fields],
      categories: templateCategories(template),
      ...(template.tags.length > 0 && { starter_tags: template.tags }),
      created_by: me,
      created_at: now(),
    }
    setProjects((current) => [...current, project])
    setNewProjectKeys((keys) => new Set(keys).add(project.key))
    saveProject(project)
    toast.success(`Created project ${project.name}`, {
      description: `Tickets will be ${project.key}-01, ${project.key}-02 …`,
    })
  }

  async function archiveProject(key: string, archived: boolean) {
    const project = projects.find((item) => item.key === key)
    if (!project) return
    const setArchived = (value: boolean | undefined) =>
      setProjects((current) => current.map((item) => (item.key === key ? { ...item, archived: value } : item)))
    setArchived(archived)
    try {
      await trackedProjectSave(() => saveProjectArchived(key, archived))
      toast.success(archived ? `Archived ${project.name}` : `Restored ${project.name}`)
    } catch (error) {
      setArchived(project.archived)
      toast.error(archived ? `Couldn't archive ${project.name}` : `Couldn't restore ${project.name}`, {
        description: error instanceof Error ? error.message : undefined,
      })
    }
  }

  function dropProject(key: string) {
    const belongs = (ticketKey: string) => projectKeyOf(ticketKey) === key
    setProjects((current) => current.filter((item) => item.key !== key))
    setTickets((current) => current.filter((ticket) => !belongs(ticket.key)))
    setComments((current) => current.filter((comment) => !belongs(comment.ticket_key)))
    setActivity((current) => current.filter((event) => event.project_key !== key && !belongs(event.ticket_key)))
  }

  // Waits for the board and throws with its message, so the dialog can show it.
  // `losesAccess`: the board stops showing this person the project once it moves.
  async function moveProject(key: string, team: string, losesAccess: boolean) {
    const project = projects.find((item) => item.key === key)
    if (!project) return
    await trackedProjectSave(() => saveProjectTeam(key, team))
    if (losesAccess) {
      // A refresh already on its way could bring it back.
      gone.current.add(key)
      ticketsRef.current.filter((ticket) => projectKeyOf(ticket.key) === key).forEach((ticket) => gone.current.add(ticket.key))
      dropProject(key)
    } else {
      setProjects((current) =>
        current.map((item) => {
          if (item.key !== key) return item
          const next = { ...item, team }
          delete next.unassigned
          return next
        })
      )
    }
    toast.success(`Moved ${project.name} to ${team}`)
  }

  function deleteProject(key: string) {
    const project = projects.find((item) => item.key === key)
    if (!project) return
    dropProject(key)
    void removeProject(key)
    toast.success(`Deleted ${project.name}`)
  }

  // `actor` is who did it: the signed-in person by default, or an agent
  // (the chat assistant) acting for them.
  async function createTicket(
    projectKey: string,
    input: {
      title: string
      status: string
      tags: string[]
      start_date?: string
      due_date?: string
    },
    actor: Actor = me
  ) {
    const stamp = now().getTime()
    const recent = ticketsRef.current.find(
      (ticket) =>
        projectKeyOf(ticket.key) === projectKey &&
        ticket.title === input.title &&
        ticket.created_by.type === actor.type &&
        ticket.created_by.id === actor.id &&
        stamp - ticket.created_at.getTime() < 10_000
    )
    if (recent) return recent.key
    // A second click while the first create is still on its way gets the same ticket.
    const creating = `${projectKey}:${actor.type}:${actor.id}:${input.title}`
    const underway = creates.current.get(creating)
    if (underway) return underway
    const created = createOnBoard(projectKey, input, actor).finally(() => creates.current.delete(creating))
    creates.current.set(creating, created)
    return created
  }

  async function createOnBoard(
    projectKey: string,
    input: {
      title: string
      status: string
      tags: string[]
      start_date?: string
      due_date?: string
    },
    actor: Actor
  ) {
    // The create waits on the board API (slow on a cold start), so say so right away.
    const pending = toast.loading("Creating ticket…", { description: input.title })
    const session = readSession()
    const response = await fetch("/api/board", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...boardContextHeaders(),
        ...(session?.secret ? { authorization: `Bearer ${session.secret}` } : {}),
      },
      // Create on the board API first; it assigns the key. Reserving a key and then
      // saving would PATCH a ticket that does not exist yet ("Ticket X was not found").
      body: JSON.stringify({
        kind: "createTicket",
        ticket: {
          project_key: projectKey,
          title: input.title,
          // Create straight into the picked column: one write, one ticket_created event.
          status: input.status,
          ...(input.start_date && { start_date: input.start_date }),
          ...(input.due_date && { due_date: input.due_date }),
        },
      }),
    }).catch(() => null)
    const body = (await response?.json().catch(() => null)) as
      | { key?: string; status?: string; created_at?: string; error?: { message?: string } }
      | null
    if (!response?.ok || typeof body?.key !== "string") {
      const error = new Error(body?.error?.message ?? "Could not create the ticket")
      toast.error("Couldn't save to the database", { id: pending, description: error.message })
      throw error
    }
    const key = body.key
    // Use the API's timestamp so this local echo matches the server's ticket_created event.
    const created_at = body.created_at ? new Date(body.created_at) : now()
    const ticket: Ticket = {
      key,
      project_key: projectKey,
      title: input.title,
      ...(input.tags.length > 0 && { tags: input.tags }),
      status: input.status,
      ...(input.start_date && { start_date: input.start_date }),
      ...(input.due_date && { due_date: input.due_date }),
      created_by: actor,
      created_at,
    }
    // A refresh may have brought the new ticket in already.
    setTickets((current) => (current.some((item) => item.key === key) ? current : [ticket, ...current]))
    setNewTicketKeys((keys) => new Set(keys).add(key))
    // Only if the API put it somewhere else (it shouldn't): move it to the picked column.
    if (body.status !== input.status) saveTicket(ticket)
    addEvent({
      action: EVENT_ACTIONS.TICKET_CREATED,
      ticket_key: key,
      actor,
      details: { status: input.status },
      created_at,
    })
    toast.success(`Created ${key}`, { id: pending, description: input.title })
    return key
  }

  // Move a ticket to another column (drag and drop, or the panel's picker)
  function moveTicket(ticketKey: string, to: string, actor: Actor = me) {
    const ticket = ticketsRef.current.find((t) => t.key === ticketKey)
    if (!ticket || ticket.status === to) return
    const approval = projects.find((project) => project.key === projectKeyOf(ticketKey))?.approval
    if (to === TICKET_STATUS.DONE && approval === APPROVAL_MODES.EVERYONE) {
      askToClose(ticket, to, actor)
      return
    }
    setStatus(ticketKey, to)
    addEvent({
      action: EVENT_ACTIONS.TICKET_MOVED,
      ticket_key: ticketKey,
      actor,
      details: { from: ticket.status, to },
      created_at: now(),
    })
    toast(`Moved ${ticketKey}`, {
      description: `To ${categoryName(to, categoriesOfTicket(ticketKey))}`,
    })
  }

  function persistTicket(ticketKey: string) {
    const updated = ticketsRef.current.find((ticket) => ticket.key === ticketKey)
    if (updated) saveTicket(updated)
  }

  function setTags(ticketKey: string, tags: string[]) {
    setTickets((current) =>
      current.map((t) => (t.key === ticketKey ? { ...t, tags } : t))
    )
    persistTicket(ticketKey)
    addEvent({
      action: EVENT_ACTIONS.TICKET_UPDATED,
      ticket_key: ticketKey,
      actor: me,
      details: { body: tags.length ? `Tags: ${tags.join(", ")}` : "Cleared the tags" },
      created_at: now(),
    })
  }

  // One save at a time. A newer draft waits, then writes the latest text,
  // so a keystroke cannot collide with the save still in flight.
  function flushDescription(ticketKey: string) {
    const previous = descriptionChain.current.get(ticketKey) ?? Promise.resolve()
    const run = previous.catch(() => undefined).then(async () => {
      if (descriptionTimers.current.has(ticketKey)) return
      if (!descriptionBaseline.current.has(ticketKey)) return
      const ticket = ticketsRef.current.find((item) => item.key === ticketKey)
      if (!ticket) return
      const next = ticket.description ?? ""
      const baseline = descriptionBaseline.current.get(ticketKey) ?? ""
      if (next === baseline) {
        descriptionBaseline.current.delete(ticketKey)
        return
      }
      try {
        await saveTicketQuiet(ticket)
      } catch (error) {
        const latest = ticketsRef.current.find((item) => item.key === ticketKey)?.description ?? ""
        const stillTyping = descriptionTimers.current.has(ticketKey) || latest !== next
        // A version conflict from this burst is retried with the latest text.
        // A conflict that remains after typing stops is still reported.
        if (stillTyping) return
        reportDescriptionSave(error)
        return
      }
      const latest = ticketsRef.current.find((item) => item.key === ticketKey)?.description ?? ""
      if (latest !== next || descriptionTimers.current.has(ticketKey)) {
        if (!descriptionTimers.current.has(ticketKey)) {
          descriptionTimers.current.set(
            ticketKey,
            window.setTimeout(() => {
              descriptionTimers.current.delete(ticketKey)
              flushDescription(ticketKey)
            }, 0)
          )
        }
        return
      }
      addEvent({
        action: EVENT_ACTIONS.TICKET_UPDATED,
        ticket_key: ticketKey,
        actor: me,
        details: { body: next ? `Description: ${next}` : "Cleared the description" },
        created_at: now(),
      })
      if ((ticketsRef.current.find((item) => item.key === ticketKey)?.description ?? "") === next) {
        descriptionBaseline.current.delete(ticketKey)
      }
    })
    descriptionChain.current.set(ticketKey, run)
  }

  function setDescription(ticketKey: string, description: string, commit = false) {
    if (!descriptionBaseline.current.has(ticketKey)) {
      const current = ticketsRef.current.find((ticket) => ticket.key === ticketKey)
      descriptionBaseline.current.set(ticketKey, current?.description ?? "")
    }
    setTickets((current) =>
      current.map((ticket) =>
        ticket.key === ticketKey ? { ...ticket, description } : ticket
      )
    )
    const pending = descriptionTimers.current.get(ticketKey)
    if (pending) window.clearTimeout(pending)
    const baseline = descriptionBaseline.current.get(ticketKey) ?? ""
    if ((description ?? "") === baseline) {
      descriptionTimers.current.delete(ticketKey)
      descriptionBaseline.current.delete(ticketKey)
      return
    }
    if (commit) {
      descriptionTimers.current.delete(ticketKey)
      flushDescription(ticketKey)
      return
    }
    descriptionTimers.current.set(
      ticketKey,
      window.setTimeout(() => {
        descriptionTimers.current.delete(ticketKey)
        flushDescription(ticketKey)
      }, DESCRIPTION_PAUSE_MS)
    )
  }

  function setTicketColor(ticketKey: string, card_color?: CategoryColor) {
    setTickets((current) =>
      current.map((ticket) =>
        ticket.key === ticketKey ? { ...ticket, card_color } : ticket
      )
    )
    persistTicket(ticketKey)
  }

  // The whole list of reviewers, in order; [] clears. names are for the local changelog line.
  function setReviewers(ticketKey: string, reviewer_ids: string[], names: string[] = reviewer_ids) {
    setTickets((current) =>
      current.map((ticket) => {
        if (ticket.key !== ticketKey) return ticket
        const next = { ...ticket, reviewer_ids }
        if (reviewer_ids.length > 0) next.reviewer_id = reviewer_ids[0]
        else delete next.reviewer_id
        return next
      })
    )
    persistTicket(ticketKey)
    addEvent({
      action: EVENT_ACTIONS.TICKET_UPDATED,
      ticket_key: ticketKey,
      actor: me,
      details: { body: names.length === 0 ? "Reviewers cleared" : names.length === 1 ? `Reviewer: ${names[0]}` : `Reviewers: ${names.join(", ")}` },
      created_at: now(),
    })
  }

  // Dates are sent explicitly, with "" meaning cleared: a ticket that simply lacks
  // the field would look unchanged to the API, so a cleared date never saved.
  function setTicketDate(ticketKey: string, field: "start_date" | "due_date", value: string) {
    const ticket = ticketsRef.current.find((item) => item.key === ticketKey)
    if (!ticket || (ticket[field] ?? "") === value) return
    const start = field === "start_date" ? value : ticket.start_date
    const due = field === "due_date" ? value : ticket.due_date
    if (start && due && start > due) {
      toast.error("Start date must be on or before the due date")
      return
    }
    const next = { ...ticket }
    if (value) next[field] = value
    else delete next[field]
    setTickets((current) => current.map((item) => (item.key === ticketKey ? next : item)))
    saveTicket({ ...next, [field]: value })
    const label = field === "start_date" ? "Start date" : "Due date"
    addEvent({
      action: EVENT_ACTIONS.TICKET_UPDATED,
      ticket_key: ticketKey,
      actor: me,
      // Same wording as the board API's event, so the server copy replaces this echo.
      details: { body: value ? `${label}: ${value}` : `${label} cleared` },
      created_at: now(),
    })
  }

  // Both dates in one change (dragging a timeline bar moves both), so the
  // "start on or before due" check never sees a half-moved ticket.
  function setTicketDates(ticketKey: string, start_date: string, due_date: string) {
    const ticket = ticketsRef.current.find((item) => item.key === ticketKey)
    if (!ticket) return
    if ((ticket.start_date ?? "") === start_date && (ticket.due_date ?? "") === due_date) return
    if (start_date && due_date && start_date > due_date) {
      toast.error("Start date must be on or before the due date")
      return
    }
    const next = { ...ticket }
    if (start_date) next.start_date = start_date
    else delete next.start_date
    if (due_date) next.due_date = due_date
    else delete next.due_date
    setTickets((current) => current.map((item) => (item.key === ticketKey ? next : item)))
    saveTicket({ ...next, start_date, due_date })
    addEvent({
      action: EVENT_ACTIONS.TICKET_UPDATED,
      ticket_key: ticketKey,
      actor: me,
      details: { body: `Dates: ${start_date || "no start"} to ${due_date || "no due date"}` },
      created_at: now(),
    })
  }

  // A project's table fields, the whole list in order (fields without an id are new). Checked
  // here with the board's own rules first, so a bad list never leaves the page.
  async function setProjectFields(projectKey: string, raw: { id?: string; name: string; type: string; options?: string[] }[]) {
    const project = projects.find((item) => item.key === projectKey)
    if (!project) return false
    const before = resolvedFieldDefs(project)
    let next: FieldDef[]
    try {
      next = parseFieldDefs(raw, before)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Couldn't change the fields")
      return false
    }
    const apply = (defs: FieldDef[]) =>
      setProjects((all) => all.map((item) => (item.key === projectKey ? { ...item, field_defs: defs, fields: defs.map((field) => field.name) } : item)))
    apply(next)
    try {
      apply(await saveProjectFields(projectKey, raw))
      return true
    } catch (error) {
      apply(before)
      toast.error("Couldn't save the fields", { description: error instanceof Error ? error.message : undefined })
      return false
    }
  }

  // One table cell; "" clears it.
  function setTicketField(ticketKey: string, field: FieldDef, value: string) {
    const ticket = ticketsRef.current.find((item) => item.key === ticketKey)
    if (!ticket || (ticket.field_values?.[field.id] ?? "") === value) return
    const withValue = (source: Ticket, next: string) => {
      const values = { ...(source.field_values ?? {}) }
      if (next) values[field.id] = next
      else delete values[field.id]
      const copy = { ...source }
      if (Object.keys(values).length > 0) copy.field_values = values
      else delete copy.field_values
      return copy
    }
    const previous = ticket.field_values?.[field.id] ?? ""
    setTickets((current) => current.map((item) => (item.key === ticketKey ? withValue(item, value) : item)))
    saveTicketFields(ticketKey, { [field.id]: value }).catch((error: unknown) => {
      setTickets((current) => current.map((item) => (item.key === ticketKey ? withValue(item, previous) : item)))
      toast.error(`Couldn't save ${field.name}`, { description: error instanceof Error ? error.message : undefined })
    })
  }

  // A card's title, changed from the ticket panel. Empty titles aren't allowed.
  function setTitle(ticketKey: string, title: string) {
    const ticket = ticketsRef.current.find((item) => item.key === ticketKey)
    const next = title.trim()
    if (!ticket || !next || next === ticket.title) return
    const updated = { ...ticket, title: next }
    setTickets((current) => current.map((item) => (item.key === ticketKey ? updated : item)))
    saveTicket(updated)
    addEvent({
      action: EVENT_ACTIONS.TICKET_UPDATED,
      ticket_key: ticketKey,
      actor: me,
      details: { body: `Title: ${next}` },
      created_at: now(),
    })
  }

  function setDueDate(ticketKey: string, due_date: string) {
    setTicketDate(ticketKey, "due_date", due_date)
  }

  function setStartDate(ticketKey: string, start_date: string) {
    setTicketDate(ticketKey, "start_date", start_date)
  }

  function createCategory(
    projectKey: string,
    { name, color }: { name: string; color: CategoryColor }
  ) {
    const slug = makeSlug(
      name,
      categoriesOf(projectKey).map((c) => c.slug)
    )
    setProjectCategories(projectKey, (current) => [
      ...current,
      { slug, name, color, order: current.length },
    ])
    toast.success(`Added category ${name}`)
  }

  function updateCategory(
    projectKey: string,
    slug: string,
    changes: { name: string; color: CategoryColor }
  ) {
    setProjectCategories(projectKey, (current) =>
      current.map((c) => (c.slug === slug ? { ...c, ...changes } : c))
    )
  }

  // Move a category (board column / table group) to a new position.
  function moveCategory(projectKey: string, slug: string, toIndex: number) {
    setProjectCategories(projectKey, (current) => {
      const ordered = [...current].sort((a, b) => a.order - b.order)
      const from = ordered.findIndex((c) => c.slug === slug)
      const to = Math.max(0, Math.min(toIndex, ordered.length - 1))
      if (from === -1 || from === to) return current
      const [moved] = ordered.splice(from, 1)
      ordered.splice(to, 0, moved)
      return ordered.map((c, order) => ({ ...c, order }))
    })
  }

  function deleteCategory(projectKey: string, slug: string, moveTo: string) {
    // The board moves the tickets when it saves the columns, so they can't end up on a missing one.
    const moved = new Set(
      ticketsRef.current.filter((t) => projectKeyOf(t.key) === projectKey && t.status === slug).map((t) => t.key)
    )
    const setMovedStatus = (status: string) =>
      setTickets((current) => current.map((t) => (moved.has(t.key) ? { ...t, status } : t)))
    setMovedStatus(moveTo)
    setProjectCategories(
      projectKey,
      (current) =>
        current
          .filter((c) => c.slug !== slug)
          .map((c, order) => ({ ...c, order })),
      { moveTo, undo: () => setMovedStatus(slug) }
    )
    toast(`Deleted category ${categoryName(slug, categoriesOf(projectKey))}`)
  }

  function comment(ticketKey: string, body: string, options: { actor?: Actor; attachments?: CommentAttachment[]; ui?: A2uiBlock } = {}) {
    const actor = options.actor ?? me
    const created_at = now()
    const attachments = options.attachments?.length ? { attachments: options.attachments } : {}
    const ui = options.ui ? { ui: options.ui } : {}
    addComment({ ticket_key: ticketKey, author: actor, body, ...attachments, ...ui, created_at, local: true })
    addEvent({
      action: EVENT_ACTIONS.COMMENT_ADDED,
      ticket_key: ticketKey,
      actor,
      details: { body },
      created_at,
    })
  }

  async function removeTicket(ticketKey: string) {
    const ticket = ticketsRef.current.find((item) => item.key === ticketKey)
    if (!ticket) return
    const ticketsSnapshot = ticketsRef.current
    const commentsSnapshot = comments
    const activitySnapshot = activity
    gone.current.add(ticketKey)
    setTickets((current) => current.filter((item) => item.key !== ticketKey))
    setComments((current) => current.filter((item) => item.ticket_key !== ticketKey))
    setActivity((current) => current.filter((item) => item.ticket_key !== ticketKey))
    try {
      await removeTicketRecord(ticketKey)
    } catch (error) {
      gone.current.delete(ticketKey)
      setTickets(() => ticketsSnapshot)
      setComments(commentsSnapshot)
      setActivity(activitySnapshot)
      toast.error("Couldn't delete the ticket", {
        description: error instanceof Error ? error.message : "The delete failed",
      })
      return
    }
    toast.success(`Deleted ${ticketKey}`)
  }

  const flushDescriptionRef = useRef(flushDescription)
  flushDescriptionRef.current = flushDescription

  useEffect(() => {
    function flushPending() {
      for (const [ticketKey, timer] of [...descriptionTimers.current]) {
        window.clearTimeout(timer)
        descriptionTimers.current.delete(ticketKey)
        flushDescriptionRef.current(ticketKey)
      }
    }
    window.addEventListener("pagehide", flushPending)
    return () => {
      window.removeEventListener("pagehide", flushPending)
      flushPending()
    }
  }, [])

  return {
    ready,
    projects,
    tickets,
    // Latest tickets, including changes made earlier in the same click
    getTickets: () => ticketsRef.current,
    activity,
    comments,
    boardAgents,
    newEventIds,
    newTicketKeys,
    newCommentIds,
    newProjectKeys,
    categoriesOf,
    tagsOf,
    createProject,
    archiveProject,
    setProjectApproval,
    renameProject,
    moveProject,
    deleteProject,
    createTicket,
    moveTicket,
    setTags,
    setDescription,
    setTitle,
    setTicketColor,
    setDueDate,
    setStartDate,
    setTicketDates,
    setProjectFields,
    setTicketField,
    setReviewers,
    approveClose,
    sendBackClose,
    deleteTicket: removeTicket,
    createCategory,
    updateCategory,
    moveCategory,
    deleteCategory,
    comment,
  }
}

type ProjectsStore = ReturnType<typeof useProjectsState>
const ProjectsContext = createContext<ProjectsStore | null>(null)

// Dedupe key for the live activity feed. A ticket is created once, so its local echo and
// the server's ticket_created event match by key even when their clocks differ.
// A server event confirms a local echo when it is the same change on the same
// ticket within a few minutes (the browser and server clocks differ).
function confirmsEcho(local: Event, server: Event) {
  if (local.action !== server.action || local.ticket_key !== server.ticket_key) return false
  if (Math.abs(local.created_at.getTime() - server.created_at.getTime()) > 5 * 60_000) return false
  for (const field of ["to", "body", "sha"] as const) {
    const a = local.details?.[field]
    const b = server.details?.[field]
    if (a !== undefined && b !== undefined && a !== b) return false
  }
  return true
}

function activityKey(event: Event) {
  if (event.action === EVENT_ACTIONS.TICKET_CREATED) return `${event.action}:${event.ticket_key}`
  return `${event.action}:${event.ticket_key}:${event.created_at.toISOString()}:${event.details?.body ?? ""}:${event.details?.sha ?? ""}`
}

export function ProjectsProvider({ children }: { children: React.ReactNode }) {
  const store = useProjectsState()
  return (
    <ProjectsContext.Provider value={store}>
      {/* reducedMotion="user": motion skips animations when the OS asks for less motion */}
      <MotionConfig reducedMotion="user">{store.ready ? children : null}</MotionConfig>
    </ProjectsContext.Provider>
  )
}

export function useProjects() {
  const store = useContext(ProjectsContext)
  if (!store)
    throw new Error("useProjects must be used inside <ProjectsProvider>")
  return store
}
