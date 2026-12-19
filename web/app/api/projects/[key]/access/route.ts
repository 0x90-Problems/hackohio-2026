import { NextResponse } from "next/server"

import { proxyBoard } from "@/lib/board-proxy"

export const dynamic = "force-dynamic"
export const revalidate = 0

// Who a project is shared with (NSB-135): GET to read it, PUT to change it. The board API checks
// that you can see the project, and that you manage it to change who it's shared with.
async function forward(request: Request, ctx: RouteContext<"/api/projects/[key]/access">) {
  const { key } = await ctx.params
  if (!/^[A-Z][A-Z0-9]{1,5}$/.test(key)) {
    return NextResponse.json({ error: { code: "not_found", message: "Unknown project" } }, { status: 404 })
  }
  return proxyBoard(request, `/projects/${key}/access`)
}

export const GET = forward
export const PUT = forward
