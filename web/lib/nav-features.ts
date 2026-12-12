"use client"

// Which NutShell services are switched on, and how many chat items wait for you: what the left
// navigation shows. Folders ship behind files.folders.enabled and Chat behind chat.enabled; each
// is asked once per page load.

import { useEffect, useState } from "react"

import { attentionCount, chatApi } from "@/lib/chat-api"
import { foldersApi } from "@/lib/folders-api"
import { useWhiteboardEnabled } from "@/lib/whiteboard-api"

let foldersCheck: Promise<boolean> | null = null
function foldersEnabled() {
  foldersCheck ??= foldersApi.enabled()
  return foldersCheck
}
let chatCheck: Promise<boolean> | null = null
function chatEnabled() {
  chatCheck ??= chatApi.enabled()
  return chatCheck
}

const CHAT_BADGE_MS = 60_000

// Mentions and unread DMs. Light, and only while you can see the page.
function useChatAttention(on: boolean, pathname: string) {
  const [count, setCount] = useState(0)
  useEffect(() => {
    if (!on) return
    let stopped = false
    const check = () => {
      if (document.visibilityState !== "visible") return
      void chatApi
        .unread()
        .then((result) => {
          if (!stopped) setCount(result.channels.reduce((sum, channel) => sum + attentionCount(channel), 0))
        })
        .catch(() => undefined) // keep what's showing; the next check retries
    }
    const first = setTimeout(check, 0)
    const timer = setInterval(check, CHAT_BADGE_MS)
    document.addEventListener("visibilitychange", check)
    return () => {
      stopped = true
      clearTimeout(first)
      clearInterval(timer)
      document.removeEventListener("visibilitychange", check)
    }
  }, [on, pathname])
  return count
}

export function useNavFeatures(signedIn: boolean, pathname: string) {
  const [foldersOn, setFoldersOn] = useState(false)
  const [chatOn, setChatOn] = useState(false)
  const whiteboardOn = useWhiteboardEnabled()
  const chatAttention = useChatAttention(chatOn && signedIn, pathname)

  useEffect(() => {
    let cancelled = false
    void foldersEnabled().then((on) => {
      if (!cancelled) setFoldersOn(on)
    })
    void chatEnabled().then((on) => {
      if (!cancelled) setChatOn(on)
    })
    return () => {
      cancelled = true
    }
  }, [])

  return { foldersOn, chatOn, whiteboardOn: whiteboardOn && foldersOn, chatAttention }
}
