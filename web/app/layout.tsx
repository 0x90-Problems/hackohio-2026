import type { Metadata } from "next"
import { Geist_Mono, Inter, Lato } from "next/font/google"

import "./globals.css"
import { AppShell } from "@/components/app-shell"
import { AuthGate } from "@/components/auth/auth-gate"
import { ChatDock } from "@/components/assistant/chat-dock"
import { OrgGate } from "@/components/org/org-onboarding"
import { ProfileDialogProvider } from "@/components/profile/profile-dialog"
import { ProjectsProvider } from "@/components/projects/projects-store"
import { ThemeProvider } from "@/components/theme-provider"
import { Toaster } from "@/components/ui/sonner"
import { TooltipProvider } from "@/components/ui/tooltip"
import { PRODUCT_NAME } from "@/lib/brand"
import { cn } from "@/lib/utils"

export const metadata: Metadata = {
  title: {
    default: PRODUCT_NAME,
    template: `%s · ${PRODUCT_NAME}`,
  },
  applicationName: PRODUCT_NAME,
  icons: {
    icon: [
      { url: "/favicon.ico", sizes: "any", type: "image/x-icon" },
      { url: "/icon-16.png", sizes: "16x16", type: "image/png" },
      { url: "/icon-32.png", sizes: "32x32", type: "image/png" },
      { url: "/icon-48.png", sizes: "48x48", type: "image/png" },
      { url: "/logo-mark.png", sizes: "512x512", type: "image/png" },
    ],
    apple: [{ url: "/apple-icon.png", sizes: "180x180", type: "image/png" }],
  },
}

const inter = Inter({subsets:['latin'],variable:'--font-sans'})

// Headings use Lato, the same typeface as the NutShell wordmark
const lato = Lato({
  subsets: ["latin"],
  weight: ["400", "700", "900"],
  variable: "--font-lato",
})

const fontMono = Geist_Mono({
  subsets: ["latin"],
  variable: "--font-mono",
})

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode
}>) {
  return (
    <html
      lang="en"
      suppressHydrationWarning
      className={cn("antialiased", fontMono.variable, "font-sans", inter.variable, lato.variable)}
    >
      <body>
        {/* Light mode is the default; dark mode still works (press "d") */}
        <ThemeProvider defaultTheme="light" enableSystem={false}>
          <TooltipProvider>
            <AuthGate>
              {/* One shared store for every page, so board changes (by people or
                  the chat assistant) survive moving between pages */}
              <ProjectsProvider>
                <ProfileDialogProvider>
                  {/* Header + left navigation around signed-in pages (the navigation reads the projects). */}
                  <AppShell>
                    {/* NEXT_PUBLIC_MULTI_ORG: someone in no org gets onboarding. Off: children as is. */}
                    <OrgGate>{children}</OrgGate>
                  </AppShell>
                  <ChatDock />
                </ProfileDialogProvider>
              </ProjectsProvider>
            </AuthGate>
            <Toaster />
          </TooltipProvider>
        </ThemeProvider>
      </body>
    </html>
  )
}
