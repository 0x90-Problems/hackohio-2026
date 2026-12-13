"use client"

import { useEffect, useRef, useState } from "react"
import Link from "next/link"
import { usePathname } from "next/navigation"
import { AnimatePresence, motion } from "motion/react"
import type {
  ContentBlock,
  Message,
  ToolResultBlock,
  ToolUseBlock,
} from "@aws-sdk/client-bedrock-runtime"

import { DEFAULT_PROJECT_KEY } from "@/lib/mock-data"
import { useAuthUser } from "@/components/auth/auth-gate"
import { readSession } from "@/lib/board-auth"
import { boardContextHeaders } from "@/lib/team-choice"
import { cn } from "@/lib/utils"
import { looksLikeMarkdown } from "@/lib/markdown-text"
import { ASSISTANT_SUGGESTIONS, offlineReply } from "@/lib/assistant/offline"
import {
  runTool,
  type ToolAction,
  type ToolContext,
} from "@/lib/assistant/tools"
import { useProjects } from "@/components/projects/projects-store"
import { ticketHref } from "@/components/board/ticket-panel"
import { AgentTag } from "@/components/actor-badge"
import {
  ArrowUpIcon,
  BotIcon,
  CheckIcon,
  MessageCircleIcon,
  XIcon,
} from "@/components/icons"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Textarea } from "@/components/ui/textarea"

// The dock is on every page, so the markdown renderer (the Documents editor, read-only) loads
// only once the assistant has replied. Until then, and for plain replies, the text shows as is.
type MarkdownViewType = typeof import("@/components/markdown-view").MarkdownView
let markdownView: Promise<MarkdownViewType> | null = null

function AssistantText({ text }: { text: string }) {
  const [View, setView] = useState<MarkdownViewType | null>(null)
  const wanted = looksLikeMarkdown(text)
  useEffect(() => {
    if (!wanted || View) return
    let live = true
    markdownView ??= import("@/components/markdown-view").then((module) => module.MarkdownView)
    markdownView.then((loaded) => live && setView(() => loaded)).catch(() => {})
    return () => {
      live = false
    }
  }, [wanted, View])
  if (!wanted || !View) return <p className="break-words whitespace-pre-wrap">{text}</p>
  return <View markdown={text} compact lineBreaks />
}

type ChatMessage = {
  id: number
  role: "user" | "assistant"
  text: string
  actions: ToolAction[]
  error?: boolean
}

// Pages that show without the assistant
const HIDDEN_ON = ["/login"]
// Most tool rounds per question, so a confused model can't loop forever
const MAX_ROUNDS = 8

// "Ask Nutty" button in the bottom-right corner of every page. It opens
// a chat with Nutty, an agent acting for you: it answers
// questions about tickets and makes changes on the board, which show up there
// as done by "Nutty". Uses a Bedrock model (Amazon Nova by default) when the server has AWS
// set up (app/api/chat), otherwise a built-in offline assistant.
export function ChatDock() {
  const pathname = usePathname()
  const store = useProjects()
  const account = useAuthUser()
  const [open, setOpen] = useState(false)
  const [ai, setAi] = useState<boolean | null>(null)
  const [model, setModel] = useState("Amazon Nova")
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [draft, setDraft] = useState("")
  const [busy, setBusy] = useState(false)
  // The conversation in Bedrock's Converse format
  const history = useRef<Message[]>([])
  const nextId = useRef(0)
  const listRef = useRef<HTMLDivElement>(null)
  // The latest store, for tool calls that finish after a re-render
  const storeRef = useRef(store)
  useEffect(() => {
    storeRef.current = store
  }, [store])

  const currentProjectKey =
    pathname.match(/^\/projects\/([^/]+)/)?.[1] ?? DEFAULT_PROJECT_KEY
  const toolContext = (): ToolContext => ({
    store: storeRef.current,
    currentProjectKey,
    ...(account && { user: { id: account._id, name: account.name } }),
  })

  // Ask the server once whether the AI is available
  useEffect(() => {
    fetch("/api/chat")
      .then((r) => r.json())
      .then((d: { ai?: boolean; model?: string }) => {
        setAi(Boolean(d.ai))
        if (d.model) setModel(d.model)
      })
      .catch(() => setAi(false))
  }, [])

  // Keep the newest message in view
  useEffect(() => {
    listRef.current?.scrollTo({
      top: listRef.current.scrollHeight,
      behavior: "smooth",
    })
  }, [messages])

  if (HIDDEN_ON.includes(pathname)) return null

  function addMessage(message: Omit<ChatMessage, "id">) {
    const id = nextId.current++
    setMessages((current) => [...current, { ...message, id }])
    return id
  }

  function updateMessage(id: number, change: (m: ChatMessage) => ChatMessage) {
    setMessages((current) => current.map((m) => (m.id === id ? change(m) : m)))
  }

  async function send(text: string) {
    const question = text.trim()
    if (!question || busy) return
    setDraft("")
    addMessage({ role: "user", text: question, actions: [] })
    setBusy(true)
    try {
      if (ai) await askModel(question)
      else {
        const reply = await offlineReply(question, toolContext())
        addMessage({ role: "assistant", ...reply })
      }
    } finally {
      setBusy(false)
    }
  }

  async function askModel(question: string) {
    // Bedrock needs user and assistant turns to alternate: drop a turn that
    // failed partway (a question with no reply, or tool calls with no results)
    for (let last = history.current.at(-1); last; last = history.current.at(-1)) {
      const unanswered =
        last.role === "user" ||
        last.content?.some((b) => b.toolUse !== undefined)
      if (!unanswered) break
      history.current.pop()
    }
    history.current.push({ role: "user", content: [{ text: question }] })
    const replyId = addMessage({ role: "assistant", text: "", actions: [] })

    for (let round = 0; round < MAX_ROUNDS; round++) {
      const response = await fetch("/api/chat", {
        method: "POST",
        // The route only answers signed-in people.
        headers: {
          "Content-Type": "application/json",
          ...boardContextHeaders(),
          ...(readSession()?.secret ? { authorization: `Bearer ${readSession()!.secret}` } : {}),
        },
        body: JSON.stringify({ messages: history.current }),
      }).catch(() => null)
      if (!response?.ok || !response.body) {
        updateMessage(replyId, (m) => ({
          ...m,
          text: "I couldn't reach the server. Try again.",
          error: true,
        }))
        return
      }

      // Read the reply line by line as it streams in
      let final: {
        content: ContentBlock[]
        stop_reason: string
      } | null = null
      const reader = response.body.getReader()
      const decoder = new TextDecoder()
      let buffer = ""
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        buffer += decoder.decode(value, { stream: true })
        const lines = buffer.split("\n")
        buffer = lines.pop() ?? ""
        for (const line of lines.filter(Boolean)) {
          const event = JSON.parse(line)
          if (event.type === "text") {
            updateMessage(replyId, (m) => ({ ...m, text: m.text + event.text }))
          } else if (event.type === "message") {
            final = event
          } else if (event.type === "error") {
            updateMessage(replyId, (m) => ({
              ...m,
              text: m.text || event.message,
              error: !m.text,
            }))
            return
          }
        }
      }
      if (!final) return

      // Keep the reply as returned (Bedrock rejects an empty turn)
      history.current.push({
        role: "assistant",
        content: final.content.length ? final.content : [{ text: "…" }],
      })

      // Blocked by a Bedrock Guardrail or the model's own content filter
      if (
        final.stop_reason === "guardrail_intervened" ||
        final.stop_reason === "content_filtered"
      ) {
        updateMessage(replyId, (m) => ({
          ...m,
          text: m.text || "I can't help with that one.",
        }))
        return
      }
      const toolCalls = final.content
        .map((b) => b.toolUse)
        .filter((b): b is ToolUseBlock => b !== undefined)
      // A tool input cut off at max_tokens may be incomplete: don't run it
      if (final.stop_reason !== "tool_use" || toolCalls.length === 0) return

      // Run every tool call, then send all results back in one message
      const results: { toolResult: ToolResultBlock }[] = await Promise.all(toolCalls.map(
        async (call) => {
          const outcome = await runTool(call.name ?? "", call.input, toolContext())
          if (outcome.action) {
            updateMessage(replyId, (m) => ({
              ...m,
              actions: [...m.actions, outcome.action!],
            }))
          }
          return {
            toolResult: {
              toolUseId: call.toolUseId,
              content: [{ text: JSON.stringify(outcome.result) }],
              status: outcome.isError ? "error" : "success",
            },
          }
        },
      ))
      history.current.push({ role: "user", content: results })
      // Separate what the assistant says after using its tools
      updateMessage(replyId, (m) => ({
        ...m,
        text: m.text && !m.text.endsWith("\n") ? m.text + "\n\n" : m.text,
      }))
    }
  }

  return (
    <div className="fixed right-4 bottom-4 z-50 flex flex-col items-end gap-3">
      <AnimatePresence>
        {open && (
          <motion.section
            key="panel"
            aria-label="Nutty"
            initial={{ opacity: 0, y: 16, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 16, scale: 0.96 }}
            transition={{ type: "spring", stiffness: 400, damping: 32 }}
            style={{ transformOrigin: "bottom right" }}
            className="flex h-[min(34rem,calc(100svh-6.5rem))] w-[min(24rem,calc(100vw-2rem))] flex-col overflow-hidden rounded-3xl border bg-popover text-popover-foreground shadow-2xl"
          >
            {/* Header */}
            <header className="flex items-center gap-2 border-b px-4 py-3">
              <span className="flex size-8 items-center justify-center rounded-full border border-dashed border-muted-foreground/60 bg-muted">
                <BotIcon className="size-4" aria-hidden />
              </span>
              <div className="flex min-w-0 flex-1 flex-col">
                <span className="flex items-center gap-1.5 text-sm font-semibold">
                  Nutty <AgentTag />
                </span>
                <span className="truncate text-xs text-muted-foreground">
                  Acting for {account?.name ?? "you"} ·{" "}
                  {ai === null
                    ? "connecting…"
                    : ai
                      ? `powered by ${model} on AWS Bedrock`
                      : "answering from the board on this device"}
                </span>
              </div>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label="Close assistant"
                onClick={() => setOpen(false)}
              >
                <XIcon />
              </Button>
            </header>

            {/* Messages */}
            <div
              ref={listRef}
              className="flex flex-1 flex-col gap-3 overflow-y-auto px-4 py-4"
              aria-live="polite"
            >
              {messages.length === 0 && (
                <div className="flex flex-col gap-3 text-sm">
                  <p className="text-muted-foreground">
                    Hi {account?.name ?? "there"}, I&apos;m Nutty! Ask me about your tickets, or tell me
                    what to change. Everything I do shows up on the board as
                    done by an agent acting for you.
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {ASSISTANT_SUGGESTIONS.map((s) => (
                      <button
                        key={s}
                        type="button"
                        onClick={() => send(s)}
                        className="rounded-full border px-3 py-1 text-xs transition-colors hover:bg-muted"
                      >
                        {s}
                      </button>
                    ))}
                  </div>
                </div>
              )}
              <AnimatePresence initial={false}>
                {messages.map((m) => (
                  <motion.div
                    key={m.id}
                    initial={{ opacity: 0, y: 8 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: 0.2 }}
                    className={cn(
                      "flex flex-col gap-1.5",
                      m.role === "user" ? "items-end" : "items-start"
                    )}
                  >
                    {(m.text || m.role === "user") &&
                      (m.role === "assistant" && !m.error ? (
                        <div className="max-w-[85%] min-w-0 rounded-2xl border border-dashed border-muted-foreground/50 bg-muted/60 px-3 py-2 text-sm">
                          <AssistantText text={m.text} />
                        </div>
                      ) : (
                        <p
                          className={cn(
                            "max-w-[85%] rounded-2xl px-3 py-2 text-sm whitespace-pre-wrap",
                            m.role === "user"
                              ? "bg-foreground text-background"
                              : "border border-dashed border-muted-foreground/50 bg-muted/60",
                            m.error && "border-destructive/50 text-destructive"
                          )}
                        >
                          {m.text}
                        </p>
                      ))}
                    {m.role === "assistant" &&
                      !m.text &&
                      m.actions.length === 0 &&
                      busy && (
                        <p className="rounded-2xl border border-dashed border-muted-foreground/50 bg-muted/60 px-3 py-2 text-sm text-muted-foreground">
                          <span className="animate-pulse">Thinking…</span>
                        </p>
                      )}
                    {m.actions.map((a, i) => (
                      <motion.div
                        key={`${a.label}-${i}`}
                        initial={{ opacity: 0, scale: 0.9 }}
                        animate={{ opacity: 1, scale: 1 }}
                        transition={{
                          type: "spring",
                          stiffness: 500,
                          damping: 30,
                        }}
                      >
                        {a.ticketKey ? (
                          <Link href={ticketHref(a.ticketKey)} scroll={false}>
                            <Badge
                              variant="outline"
                              className="h-auto gap-1 py-1 font-normal hover:bg-muted"
                            >
                              <CheckIcon /> {a.label}
                            </Badge>
                          </Link>
                        ) : (
                          <Badge
                            variant="outline"
                            className="h-auto gap-1 py-1 font-normal"
                          >
                            <CheckIcon /> {a.label}
                          </Badge>
                        )}
                      </motion.div>
                    ))}
                  </motion.div>
                ))}
              </AnimatePresence>
            </div>

            {/* Input */}
            <form
              className="flex items-end gap-2 border-t p-3"
              onSubmit={(e) => {
                e.preventDefault()
                send(draft)
              }}
            >
              <Textarea
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault()
                    send(draft)
                  }
                }}
                placeholder="Ask or tell the assistant…"
                aria-label="Message the assistant"
                rows={1}
                className="max-h-28 min-h-9 resize-none"
              />
              <Button
                type="submit"
                size="icon"
                variant="secondary"
                aria-label="Send"
                disabled={!draft.trim() || busy}
              >
                <ArrowUpIcon />
              </Button>
            </form>
          </motion.section>
        )}
      </AnimatePresence>

      <motion.div whileHover={{ scale: 1.04 }} whileTap={{ scale: 0.96 }}>
        <Button
          variant="outline"
          onClick={() => setOpen((o) => !o)}
          aria-expanded={open}
          className="h-11 gap-2 rounded-full border-dashed bg-popover px-4 shadow-lg"
        >
          {open ? <XIcon /> : <MessageCircleIcon />}
          <span className="hidden sm:inline">
            {open ? "Close" : "Ask Nutty"}
          </span>
          <span className="sr-only sm:hidden">
            {open ? "Close assistant" : "Ask Nutty"}
          </span>
        </Button>
      </motion.div>
    </div>
  )
}
