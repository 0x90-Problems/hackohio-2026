// The board as a list, for people using a keyboard or a screen reader. No editor code in here.
// Everything in a row comes from board content, so it's only ever rendered as text.

export type OutlineElement = {
  id: string
  type: string
  x?: number
  y?: number
  isDeleted?: boolean
  text?: string
  name?: string | null
  containerId?: string | null
  frameId?: string | null
  // Groups the shape is in, innermost first (Excalidraw's order).
  groupIds?: readonly string[] | null
  boundElements?: readonly { id: string; type: string }[] | null
  startBinding?: { elementId: string } | null
  endBinding?: { elementId: string } | null
  customData?: unknown
}

export type OutlineRow = {
  id: string
  kind: string // what it is, in words: "Rectangle", "Arrow"
  label: string // what it says, if anything
  inFrame: boolean
  byAgent: boolean
  // How far in: 0 at the top, +1 inside a frame or a group.
  depth: number
  // Set on a group's own row ("group:<id>"); its members follow it, one level in.
  groupId?: string
}

const KINDS: Record<string, string> = {
  rectangle: "Rectangle",
  ellipse: "Ellipse",
  diamond: "Diamond",
  arrow: "Arrow",
  line: "Line",
  freedraw: "Drawing",
  text: "Text",
  frame: "Frame",
  image: "Image",
}

const MAX_LABEL = 120

function short(text: string) {
  const flat = text.replace(/\s+/g, " ").trim()
  return flat.length > MAX_LABEL ? `${flat.slice(0, MAX_LABEL - 1)}…` : flat
}

// Top to bottom, then left to right, the order someone reads a page.
function readingOrder(a: { id: string; x?: number; y?: number }, b: { id: string; x?: number; y?: number }) {
  return (a.y ?? 0) - (b.y ?? 0) || (a.x ?? 0) - (b.x ?? 0) || a.id.localeCompare(b.id)
}

export function outlineOf(elements: readonly OutlineElement[]): OutlineRow[] {
  const live = elements.filter((el) => !el.isDeleted)
  const byId = new Map(live.map((el) => [el.id, el]))

  const textOf = (el: OutlineElement | undefined): string => {
    if (!el) return ""
    if (el.type === "text") return el.text ?? ""
    if (el.type === "frame") return el.name ?? ""
    const bound = el.boundElements?.find((b) => b.type === "text")
    return bound ? (byId.get(bound.id)?.text ?? "") : ""
  }

  const nameOf = (el: OutlineElement | undefined) => {
    if (!el) return ""
    return short(textOf(el)) || (KINDS[el.type] ?? "shape").toLowerCase()
  }

  const row = (el: OutlineElement, inFrame: boolean, depth = inFrame ? 1 : 0): OutlineRow => {
    let label = short(textOf(el))
    if (el.type === "arrow" && !label) {
      const [from, to] = [el.startBinding && byId.get(el.startBinding.elementId), el.endBinding && byId.get(el.endBinding.elementId)]
      if (from && to) label = `from ${nameOf(from)} to ${nameOf(to)}`
      else if (from) label = `from ${nameOf(from)}`
      else if (to) label = `to ${nameOf(to)}`
    }
    const author = (el.customData as { created_by?: { type?: string } } | undefined)?.created_by
    return { id: el.id, kind: KINDS[el.type] ?? "Shape", label, inFrame, byAgent: author?.type === "agent", depth }
  }

  // A label belongs to its shape, and a shape in a frame sits under that frame.
  const shown = live.filter((el) => !(el.type === "text" && el.containerId && byId.has(el.containerId)))
  const frames = new Set(shown.filter((el) => el.type === "frame").map((el) => el.id))
  const inFrame = (el: OutlineElement) => Boolean(el.frameId && frames.has(el.frameId))

  const rows: OutlineRow[] = []
  // The group a shape is in at a nesting level (0 = outermost), if any.
  const groupAt = (el: OutlineElement, level: number) => {
    const ids = el.groupIds ?? []
    return ids.length > level ? ids[ids.length - 1 - level] : null
  }
  type Item = { id: string; x: number; y: number; el?: OutlineElement; members?: OutlineElement[] }
  // Lists `els` at one depth: loose shapes and groups in reading order; a group's members follow it
  // one level in, and a frame's shapes follow the frame.
  const emit = (els: OutlineElement[], depth: number, framed: boolean, level: number) => {
    const groups = new Map<string, OutlineElement[]>()
    const items: Item[] = []
    for (const el of els) {
      const gid = groupAt(el, level)
      if (gid) groups.set(gid, [...(groups.get(gid) ?? []), el])
      else items.push({ id: el.id, x: el.x ?? 0, y: el.y ?? 0, el })
    }
    for (const [gid, members] of groups) {
      items.push({ id: gid, x: Math.min(...members.map((m) => m.x ?? 0)), y: Math.min(...members.map((m) => m.y ?? 0)), members })
    }
    for (const item of items.sort(readingOrder)) {
      if (item.el) {
        rows.push(row(item.el, framed, depth))
        if (item.el.type === "frame") emit(shown.filter((candidate) => candidate.frameId === item.el!.id), depth + 1, true, 0)
        continue
      }
      const members = item.members!
      // A group with one shape left (the rest deleted) is just that shape.
      if (members.length === 1) {
        emit(members, depth, framed, level + 1)
        continue
      }
      const said = members.map((member) => textOf(member)).filter(Boolean)
      const label = short(`${members.length} items${said.length ? `: ${said.join(", ")}` : ""}`)
      rows.push({ id: `group:${item.id}`, kind: "Group", label, inFrame: framed, byAgent: false, depth, groupId: item.id })
      emit(members, depth + 1, framed, level + 1)
    }
  }
  emit(shown.filter((candidate) => !inFrame(candidate)), 0, false, 0)
  return rows
}

export function describeRow(row: OutlineRow) {
  const words = row.label ? `${row.kind}: ${row.label}` : row.kind
  const where = row.inFrame ? ", in the frame above" : ""
  return `${words}${where}${row.byAgent ? ", added by an agent" : ""}`
}

export function matchesFilter(row: OutlineRow, filter: string) {
  const wanted = filter.trim().toLowerCase()
  return !wanted || `${row.kind} ${row.label}`.toLowerCase().includes(wanted)
}
