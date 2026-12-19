import assert from "node:assert/strict"
import test from "node:test"

import { mentions, notificationsFor, unreadCount } from "./notifications.ts"

const NOW = new Date("2026-12-19T12:00:00Z")
const ago = (hours) => new Date(NOW.getTime() - hours * 3_600_000)
const me = { id: "user_me", name: "Dylan Damiano", username: "dylan" }
const ana = { type: "human", id: "user_ana", name: "Ana" }
const myAgent = { type: "agent", id: "agent_x", name: "Claude", acting_for: "user_me" }
const actions = { TICKET_MOVED: "ticket_moved", TICKET_APPROVED: "ticket_approved", APPROVAL_SENT_BACK: "approval_sent_back" }
const ticket = (key, extra = {}) => ({ key, title: `${key} title`, status: "todo", created_by: ana, created_at: ago(48), ...extra })
const run = (parts) =>
  notificationsFor({ me, tickets: [], comments: [], events: [], approvals: [], reviews: [], actions, columnName: (_key, slug) => slug.toUpperCase(), now: NOW, ...parts })

test("@mentions match the first name or username, not other words or emails", () => {
  assert.ok(mentions("thanks @Dylan!", me))
  assert.ok(mentions("@dylan can you look", me))
  assert.ok(!mentions("@dylanx and @dylan-bot", me))
  assert.ok(!mentions("mail dylan@example.com", me))
})

test("approvals and picked reviews come first-class; a review nobody was picked for doesn't", () => {
  const asked = ticket("A-1", { approval_request: { by: ana, at: ago(1), from: "in_review", to: "done" } })
  const picked = ticket("A-2", { reviewer_ids: ["user_me"] })
  const open = ticket("A-3")
  const kinds = run({ tickets: [asked, picked, open], approvals: [asked], reviews: [picked, open] }).map((n) => `${n.kind}:${n.ticket_key}`)
  assert.deepEqual(kinds, ["approval:A-1", "review:A-2"])
})

test("comments: on tickets you're part of, or mentioning you anywhere; never your own or your agent's", () => {
  const mineTicket = ticket("M-1", { created_by: { type: "human", id: "user_me" } })
  const other = ticket("O-1")
  const comments = [
    { ticket_key: "M-1", author: ana, body: "Looks good", created_at: ago(2) },
    { ticket_key: "O-1", author: ana, body: "Not about you", created_at: ago(3) },
    { ticket_key: "O-1", author: ana, body: "cc @dylan please", created_at: ago(4) },
    { ticket_key: "M-1", author: myAgent, body: "Done by your agent", created_at: ago(5) },
    { ticket_key: "M-1", author: ana, body: "Too old", created_at: ago(24 * 20) },
  ]
  const items = run({ tickets: [mineTicket, other], comments })
  assert.deepEqual(items.map((n) => [n.kind, n.ticket_key, n.detail]), [["comment", "M-1", "Looks good"], ["mention", "O-1", "cc @dylan please"]])
})

test("events on tickets you opened: moved (with the column's name), approved, sent back with the reason", () => {
  const mineTicket = ticket("M-1", { created_by: { type: "human", id: "user_me" } })
  const events = [
    { action: "ticket_moved", ticket_key: "M-1", actor: ana, details: { to: "done" }, created_at: ago(1) },
    { action: "approval_sent_back", ticket_key: "M-1", actor: ana, details: { body: "needs tests" }, created_at: ago(2) },
    { action: "ticket_approved", ticket_key: "M-1", actor: ana, created_at: ago(3) },
    { action: "ticket_moved", ticket_key: "M-1", actor: myAgent, details: { to: "doing" }, created_at: ago(4) },
    { action: "ticket_moved", ticket_key: "O-1", actor: ana, details: { to: "done" }, created_at: ago(1) },
  ]
  const items = run({ tickets: [mineTicket, ticket("O-1")], events })
  assert.equal(items[0].after, "to DONE")
  assert.deepEqual(items.map((n) => [n.kind, n.text, n.detail]), [["moved", "moved", undefined], ["sent_back", "sent back", "needs tests"], ["approved", "approved closing", undefined]])
})

test("newest first; unread counts what's newer than when you last looked", () => {
  const mineTicket = ticket("M-1", { created_by: { type: "human", id: "user_me" } })
  const comments = [1, 5, 3].map((h) => ({ ticket_key: "M-1", author: ana, body: `${h}h`, created_at: ago(h) }))
  const items = run({ tickets: [mineTicket], comments })
  assert.deepEqual(items.map((n) => n.detail), ["1h", "3h", "5h"])
  assert.equal(unreadCount(items, null), 3)
  assert.equal(unreadCount(items, ago(4)), 2)
})
