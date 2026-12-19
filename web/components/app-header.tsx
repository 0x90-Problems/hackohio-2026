"use client"

import { useEffect, useState, useSyncExternalStore } from "react"
import Link from "next/link"
import { usePathname } from "next/navigation"
import { useTheme } from "next-themes"
import {
  BotIcon,
  Building2Icon,
  FolderIcon,
  FolderKanbanIcon,
  KeyRoundIcon,
  LayoutGridIcon,
  LogOutIcon,
  MessagesSquareIcon,
  MoonIcon,
  PenToolIcon,
  SunIcon,
  UserIcon,
  UsersIcon,
} from "@/components/icons"

import { clearSession, readSessionExpiry, readSessionUser, subscribeAuth } from "@/lib/board-auth"
import { absoluteTime } from "@/lib/format"
import { attentionCount, chatApi } from "@/lib/chat-api"
import { foldersApi } from "@/lib/folders-api"
import { whiteboardEnabled } from "@/lib/whiteboard-api"
import { keepYes } from "@/lib/service-check"
import { Logo } from "@/components/logo"
import { OrgSwitcher } from "@/components/org/org-switcher"
import { NotificationsBell } from "@/components/notifications-bell"
import { multiOrgOn } from "@/lib/org-choice"
import { cn } from "@/lib/utils"
import { HumanAvatar } from "@/components/actor-badge"
import { SidebarTrigger } from "@/components/ui/sidebar"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  NavigationMenu,
  NavigationMenuItem,
  NavigationMenuLink,
  NavigationMenuList,
  navigationMenuTriggerStyle,
} from "@/components/ui/navigation-menu"

const NAV_LINKS = [
  { href: "/projects", label: "Projects", icon: FolderKanbanIcon },
  { href: "/teams", label: "Teams", icon: UsersIcon },
  { href: "/organization", label: "Organization", icon: Building2Icon },
  { href: "/agents", label: "Agents", icon: BotIcon },
  { href: "/api", label: "API", icon: KeyRoundIcon },
]

// The launcher lists NutShell's services (not the page nav, which is already in
// the header). Services that aren't built yet show as "Soon" and can't be opened.
const SERVICES = [
  { label: "Boards", description: "Projects, tickets and roadmaps", href: "/projects", icon: FolderKanbanIcon },
  { label: "Folders", description: "Shared files and documents", icon: FolderIcon },
  { label: "Chat", description: "Team chat with channels", icon: MessagesSquareIcon },
  // Boards live in folders, so the tile opens Folders (create one with "New board").
  { label: "Whiteboard", description: "Draw live with people and agents", icon: PenToolIcon },
] as const

// Folders ship behind files.folders.enabled and Chat behind chat.enabled.
const foldersEnabled = keepYes(() => foldersApi.enabled())
const chatEnabled = keepYes(() => chatApi.enabled())

// Pages that show without the header.
const NO_HEADER = ["/login", "/signup"]
const CHAT_BADGE_MS = 60_000

// Mentions and unread DMs, for the launcher. Light, and only while you can see the page.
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

/** navTrigger: on project pages, a button that shows or hides the project's left navigation. */
export function AppHeader({ navTrigger = false }: { navTrigger?: boolean } = {}) {
  const pathname = usePathname()
  const { resolvedTheme, setTheme } = useTheme()
  const sessionUser = useSyncExternalStore(subscribeAuth, readSessionUser, () => null)
  const sessionEnds = useSyncExternalStore(subscribeAuth, readSessionExpiry, () => null)
  const [foldersOn, setFoldersOn] = useState(false)
  const [chatOn, setChatOn] = useState(false)
  const [whiteboardOn, setWhiteboardOn] = useState(false)
  // Bumped when the launcher opens, so a service that was off is asked about again.
  const [asked, setAsked] = useState(0)
  const chatAttention = useChatAttention(chatOn && Boolean(sessionUser), pathname)
  const chatBadge = chatAttention > 99 ? "99+" : String(chatAttention)

  // Again after signing in (the first ask can go out before the session exists) and on opening the launcher.
  const signedInAs = sessionUser?._id ?? null
  useEffect(() => {
    let cancelled = false
    const set = (update: (on: boolean) => void) => (on: boolean) => !cancelled && update(on)
    void foldersEnabled().then(set(setFoldersOn))
    void chatEnabled().then(set(setChatOn))
    void whiteboardEnabled().then(set(setWhiteboardOn))
    return () => {
      cancelled = true
    }
  }, [signedInAs, asked])

  if (NO_HEADER.includes(pathname) || !sessionUser) return null

  const name = sessionUser.name
  const detail = sessionUser.role ?? sessionUser.team

  return (
    <header className="sticky top-0 z-20 h-14 border-b bg-background/95 backdrop-blur">
      {/* Three columns (1fr auto 1fr) so the links sit in the true center whatever the sides hold. */}
      <div className="mx-auto grid h-14 max-w-screen-2xl grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-3 px-4">
        {/* Left: the project navigation's button (project pages), app launcher + logo */}
        <div className="flex min-w-0 items-center gap-3">
          {navTrigger ? <SidebarTrigger aria-label="Show or hide the project navigation" /> : null}
          <DropdownMenu onOpenChange={(open) => open && setAsked((n) => n + 1)}>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                className="relative"
                aria-label={chatAttention ? `Open NutShell apps, ${chatBadge} waiting for you in Chat` : "Open NutShell apps"}
              >
                <LayoutGridIcon aria-hidden="true" />
                {chatAttention ? (
                  <span className="absolute -top-0.5 -right-0.5 min-w-4 rounded-full bg-foreground px-1 text-center text-[10px] leading-4 font-medium text-background" aria-hidden="true">
                    {chatBadge}
                  </span>
                ) : null}
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="w-80 p-2">
              <DropdownMenuLabel className="text-xs text-muted-foreground">NutShell apps</DropdownMenuLabel>
              <div className="grid grid-cols-2 gap-1">
                {SERVICES.map((base) =>
                  base.label === "Folders" && foldersOn
                    ? { ...base, href: "/files" }
                    : base.label === "Chat" && chatOn
                      ? { ...base, href: "/chat" }
                      : base.label === "Whiteboard" && whiteboardOn && foldersOn
                        ? { ...base, href: "/boards" }
                        : base
                ).map((service) => {
                  const tile = (
                    <>
                      <span className="flex size-9 items-center justify-center rounded-lg border bg-muted/40">
                        <service.icon className="size-5" aria-hidden="true" />
                      </span>
                      <span className="flex items-center gap-1.5 text-sm font-medium">
                        {service.label}
                        {service.label === "Chat" && chatAttention ? (
                          <span className="rounded-full bg-foreground px-1.5 text-[10px] leading-4 font-medium text-background">{chatBadge}</span>
                        ) : null}
                        {!("href" in service) && (
                          <span className="rounded border border-dashed px-1 text-[10px] font-normal text-muted-foreground">
                            Soon
                          </span>
                        )}
                      </span>
                      <span className="text-xs leading-snug text-muted-foreground">{service.description}</span>
                    </>
                  )
                  return "href" in service ? (
                    <DropdownMenuItem
                      key={service.label}
                      asChild
                      className={cn(
                        "flex h-auto flex-col items-start gap-1 rounded-lg p-2.5 whitespace-normal",
                        pathname.startsWith(service.href) && "bg-muted"
                      )}
                    >
                      <Link href={service.href}>{tile}</Link>
                    </DropdownMenuItem>
                  ) : (
                    <DropdownMenuItem
                      key={service.label}
                      disabled
                      aria-label={`${service.label}, coming soon`}
                      className="flex h-auto flex-col items-start gap-1 rounded-lg p-2.5 whitespace-normal"
                    >
                      {tile}
                    </DropdownMenuItem>
                  )
                })}
              </div>
              {/* The page nav is hidden below xl, so the launcher carries it there. */}
              <div className="xl:hidden">
                <DropdownMenuSeparator />
                <DropdownMenuItem asChild>
                  <Link href="/">Home</Link>
                </DropdownMenuItem>
                {NAV_LINKS.map((link) => (
                  <DropdownMenuItem key={link.href} asChild>
                    <Link href={link.href}>
                      <link.icon className="size-4" aria-hidden="true" />
                      {link.label}
                    </Link>
                  </DropdownMenuItem>
                ))}
              </div>
            </DropdownMenuContent>
          </DropdownMenu>

          <Link href="/" className="shrink-0 text-foreground">
            <Logo />
          </Link>
        </div>

        {/* Center: main navigation (hidden on small screens; use the launcher there) */}
        <NavigationMenu viewport={false} className="hidden xl:flex">
          <NavigationMenuList>
            {NAV_LINKS.map((link) => {
              const active = pathname.startsWith(link.href)
              return (
                <NavigationMenuItem key={link.href}>
                  <NavigationMenuLink
                    asChild
                    active={active}
                    className={cn(
                      navigationMenuTriggerStyle(),
                      "text-muted-foreground data-active:bg-muted data-active:text-foreground"
                    )}
                  >
                    <Link href={link.href} className="gap-2">
                      {link.icon && <link.icon className="size-5" aria-hidden="true" />}
                      {link.label}
                    </Link>
                  </NavigationMenuLink>
                </NavigationMenuItem>
              )
            })}
          </NavigationMenuList>
        </NavigationMenu>

        {/* Right: several orgs' org and team switcher, notifications, then the current user */}
        <div className="col-start-3 flex min-w-0 items-center justify-end gap-1">
          {multiOrgOn() ? <OrgSwitcher /> : null}
          <NotificationsBell />
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" className="gap-2" title={name}>
                {/* Avatar only on phones; the menu names you. */}
                <span className="max-w-40 truncate text-sm max-sm:sr-only">{name}</span>
                <HumanAvatar name={name} userId={sessionUser._id} />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-52">
              <DropdownMenuLabel>
                <div className="font-medium">{name}</div>
                <div className="text-xs font-normal text-muted-foreground">
                  {detail}
                </div>
                {sessionEnds !== null ? (
                  <div className="pt-1 text-xs font-normal text-muted-foreground">
                    Signed in until {absoluteTime(new Date(sessionEnds))}
                  </div>
                ) : null}
              </DropdownMenuLabel>
              <DropdownMenuSeparator />
              <DropdownMenuItem asChild>
                <Link href="/profile">
                  <UserIcon aria-hidden="true" />
                  Your profile
                </Link>
              </DropdownMenuItem>
              <DropdownMenuItem
                onSelect={() => setTheme(resolvedTheme === "dark" ? "light" : "dark")}
              >
                {resolvedTheme === "dark" ? (
                  <SunIcon aria-hidden="true" />
                ) : (
                  <MoonIcon aria-hidden="true" />
                )}
                {resolvedTheme === "dark" ? "Light mode" : "Dark mode"}
              </DropdownMenuItem>
              <DropdownMenuItem asChild>
                <Link
                  href="/login"
                  onClick={() => {
                    clearSession()
                  }}
                >
                  <LogOutIcon aria-hidden="true" />
                  Log out
                </Link>
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>
    </header>
  )
}
