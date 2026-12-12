"use client"

// The page frame for signed-in pages: the header across the top, the left navigation, and the
// page. Sign-in pages get the page alone. Whether the navigation is collapsed is remembered for
// each viewer in localStorage.

import { useState, useSyncExternalStore } from "react"
import { usePathname } from "next/navigation"

import { AppHeader } from "@/components/app-header"
import { AppSidebar } from "@/components/app-sidebar"
import { SidebarProvider } from "@/components/ui/sidebar"
import { readSessionUser, subscribeAuth } from "@/lib/board-auth"
import { useNavFeatures } from "@/lib/nav-features"

// Pages that show without the header and navigation.
export const NO_CHROME = ["/login", "/signup", "/invite"]
const COLLAPSED_KEY = "nutshell.nav.collapsed"

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname()
  const sessionUser = useSyncExternalStore(subscribeAuth, readSessionUser, () => null)
  const features = useNavFeatures(Boolean(sessionUser), pathname)
  if (!sessionUser || NO_CHROME.includes(pathname)) return <>{children}</>
  return <SignedInShell features={features}>{children}</SignedInShell>
}

// Mounted only in the browser (the session is read there), so it can read localStorage up front.
function SignedInShell({ features, children }: { features: ReturnType<typeof useNavFeatures>; children: React.ReactNode }) {
  const [open, setOpen] = useState(() => {
    try {
      return localStorage.getItem(COLLAPSED_KEY) !== "true"
    } catch {
      return true
    }
  })
  return (
    <SidebarProvider
      open={open}
      onOpenChange={(next) => {
        setOpen(next)
        try {
          localStorage.setItem(COLLAPSED_KEY, String(!next))
        } catch {
          // Storage can be blocked; the navigation still collapses for this page.
        }
      }}
      className="flex-col"
    >
      <AppHeader />
      <div className="flex w-full flex-1">
        <AppSidebar {...features} />
        <div className="min-w-0 flex-1">{children}</div>
      </div>
    </SidebarProvider>
  )
}
