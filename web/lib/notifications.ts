// What the bell in the header lists: things on the board that happened to you, newest first.
// Worked out from the board the page already has; nothing extra is stored but when you last looked.
// No runtime imports (the event names come in as an argument), so lib/notifications.test.mjs can
// run it with plain node.

import type { Actor, Comment, Event, Ticket } from "@/lib/types"

export type NotificationKind = "approval" | "review" | "mention" | "comment" | "moved" | "approved" | "sent_back"

export type Notification = {
  id: string
  kind: NotificationKind
  at: Date
  actor: Actor
  ticket_key: string
  title: string
  // The rest of the sentence after the actor's name, such as "commented on", and what follows the
  // ticket's key, such as "to Done".
  text: string
  after?: string
  // A line under it: a comment's first words, a send-back reason.
  detail?: string
}

type Me = { id: string; name: string; username?: string }
type Actions = { TICKET_MOVED: string; TICKET_APPROVED: string; APPROVAL_SENT_BACK: string }

const DAYS = 14
const MAX = 50

/** You, or one of your agents: neither is news to you. */
function isMe(actor: Actor, me: Me) {
  return actor.id === me.id || (actor.type === "agent" && actor.acting_for === me.id)
}

function reviewers(ticket: Ticket) {
  return ticket.reviewer_ids ?? (ticket.reviewer_id ? [ticket.reviewer_id] : [])
}

/** "@Dylan" or "@dylan" (first name or username), not inside another word. */
export function mentions(body: string, me: Me) {
  const handles = [me.name.trim().split(/\s+/)[0], me.username].filter((handle): handle is string => Boolean(handle))
  return handles.some((handle) => new RegExp(`(^|[^\\w@])@${handle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\w-])`, "i").test(body))
}

function excerpt(text: string, length = 120) {
  const flat = text.replace(/\s+/g, " ").trim()
  return flat.length > length ? `${flat.slice(0, length - 1)}…` : flat
}

export function notificationsFor(input: {
  me: Me
  tickets: Ticket[]
  comments: Comment[]
  events: Event[]
  // Closes and reviews waiting on you (the same lists as the home page's Pending actions).
  approvals: Ticket[]
  reviews: Ticket[]
  actions: Actions
  // A column's name from its slug, for "moved it to Done".
  columnName: (ticketKey: string, slug: string) => string
  now?: Date
}): Notification[] {
  const { me, tickets, actions } = input
  const since = (input.now ?? new Date()).getTime() - DAYS * 24 * 3_600_000
  const byKey = new Map(tickets.map((ticket) => [ticket.key, ticket]))
  const title = (key: string) => byKey.get(key)?.title ?? key
  const out: Notification[] = []

  for (const ticket of input.approvals) {
    const request = ticket.approval_request
    if (!request) continue
    out.push({ id: `approval:${ticket.key}:${request.at.toISOString()}`, kind: "approval", at: request.at, actor: request.by, ticket_key: ticket.key, title: ticket.title, text: "asked you to approve closing" })
  }
  for (const ticket of input.reviews) {
    if (!reviewers(ticket).includes(me.id)) continue // only when you were picked, not everyone's review column
    out.push({ id: `review:${ticket.key}`, kind: "review", at: ticket.created_at, actor: ticket.created_by, ticket_key: ticket.key, title: ticket.title, text: "is waiting for your review on" })
  }

  // Tickets you're part of: you opened it, review it, or said something on it.
  const mine = new Set(tickets.filter((ticket) => isMe(ticket.created_by, me) || reviewers(ticket).includes(me.id)).map((ticket) => ticket.key))
  for (const comment of input.comments) if (isMe(comment.author, me)) mine.add(comment.ticket_key)

  for (const comment of input.comments) {
    if (comment.created_at.getTime() < since || isMe(comment.author, me)) continue
    const mentioned = mentions(comment.body, me)
    if (!mentioned && !mine.has(comment.ticket_key)) continue
    out.push({
      id: `comment:${comment.ticket_key}:${comment.created_at.toISOString()}:${comment.author.id}`,
      kind: mentioned ? "mention" : "comment",
      at: comment.created_at,
      actor: comment.author,
      ticket_key: comment.ticket_key,
      title: title(comment.ticket_key),
      text: mentioned ? "mentioned you on" : "commented on",
      detail: excerpt(comment.body),
    })
  }

  // What others did to tickets you opened.
  for (const event of input.events) {
    if (event.created_at.getTime() < since || isMe(event.actor, me) || !event.ticket_key) continue
    const ticket = byKey.get(event.ticket_key)
    if (!ticket || !isMe(ticket.created_by, me)) continue
    const base = { at: event.created_at, actor: event.actor, ticket_key: event.ticket_key, title: ticket.title }
    const id = `${event.action}:${event.ticket_key}:${event.created_at.toISOString()}`
    if (event.action === actions.TICKET_MOVED && event.details?.to) {
      out.push({ ...base, id, kind: "moved", text: "moved", after: `to ${input.columnName(event.ticket_key, event.details.to)}` })
    } else if (event.action === actions.TICKET_APPROVED) {
      out.push({ ...base, id, kind: "approved", text: "approved closing" })
    } else if (event.action === actions.APPROVAL_SENT_BACK) {
      out.push({ ...base, id, kind: "sent_back", text: "sent back", ...(event.details?.body ? { detail: excerpt(event.details.body) } : {}) })
    }
  }

  return out.sort((a, b) => b.at.getTime() - a.at.getTime()).slice(0, MAX)
}

/** New since you last opened the bell. */
export function unreadCount(items: Notification[], seenAt: Date | null) {
  return seenAt ? items.filter((item) => item.at.getTime() > seenAt.getTime()).length : items.length
}
