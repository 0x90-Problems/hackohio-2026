"use client"

import { useEffect } from "react"

import { readSessionUser } from "@/lib/board-auth"

// What you opened lately (projects, tickets, documents, whiteboards, folders, chat channels), for
// the home page's "Recently viewed" row. Kept in this browser per person: a convenience, so it
// doesn't follow you to another device and is fine to lose.

export type RecentKind = "project" | "ticket" | "document" | "whiteboard" | "folder" | "channel"

export type RecentItem = {
  kind: RecentKind
  // Unique within its kind (a project key, ticket key, node id, channel id).
  id: string
  title: string
  href: string
  // A line under the title: the project's name, the folder a document is in.
  detail?: string
  viewed_at: string
}

// Enough for a working day; the home page shows the last RECENT_HOURS of it.
const MAX = 30
export const RECENT_HOURS = 8
const PREFIX = "nutshell.recent."

function storageKey() {
  const user = readSessionUser()
  return user ? PREFIX + user._id : null
}

/** Newest first. Empty when signed out or storage is blocked. */
export function readRecent(): RecentItem[] {
  const key = storageKey()
  if (!key) return []
  try {
    const items = JSON.parse(localStorage.getItem(key) ?? "[]")
    return Array.isArray(items) ? items.filter((item) => item && typeof item.href === "string" && typeof item.title === "string") : []
  } catch {
    return []
  }
}

/** Puts this at the front (once: opening it again moves it up). */
export function recordVisit(item: Omit<RecentItem, "viewed_at">, now = new Date()) {
  const key = storageKey()
  if (!key || !item.title.trim()) return
  const rest = readRecent().filter((other) => !(other.kind === item.kind && other.id === item.id))
  const next = [{ ...item, viewed_at: now.toISOString() }, ...rest].slice(0, MAX)
  try {
    localStorage.setItem(key, JSON.stringify(next))
  } catch {
    // storage full or blocked: the row just won't show this one
  }
}

/** Removes one, for a card whose page is gone (deleted, or access removed). */
export function forgetVisit(kind: RecentKind, id: string) {
  const key = storageKey()
  if (!key) return
  try {
    localStorage.setItem(key, JSON.stringify(readRecent().filter((item) => !(item.kind === kind && item.id === id))))
  } catch {
    // storage blocked
  }
}

/** Records the page once it has a name; again when the name changes (a rename). */
export function useRecordVisit(item: Omit<RecentItem, "viewed_at"> | null) {
  const kind = item?.kind
  const id = item?.id
  const title = item?.title
  const href = item?.href
  const detail = item?.detail
  useEffect(() => {
    if (!kind || !id || !title || !href) return
    recordVisit({ kind, id, title, href, ...(detail ? { detail } : {}) })
  }, [kind, id, title, href, detail])
}
