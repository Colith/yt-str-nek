import { NextResponse } from "next/server"
import { requireRoles, PANEL_ACCESS_ROLES } from "@/lib/authorize"
import { prisma } from "@/lib/prisma"
import { markAsPlayed, queueOrder } from "@/lib/songs"
import { resolveStreamerId } from "@/lib/streamers"

/** Marca la primera canción de un streamer como reproducida y la mueve al historial. */
export async function POST(req: Request) {
  const guard = await requireRoles(PANEL_ACCESS_ROLES)
  if (guard instanceof NextResponse) return guard

  const body = await req.json().catch(() => ({}))
  const target = await resolveStreamerId(guard.session, body.streamerId)
  if (target instanceof NextResponse) return target
  const { streamerId } = target

  const first = await prisma.queueItem.findFirst({
    where: { streamerId },
    orderBy: queueOrder,
    include: { song: true },
  })

  if (!first) {
    return NextResponse.json({ error: "La cola está vacía" }, { status: 400 })
  }

  if (typeof body.queueItemId === "string" && body.queueItemId !== first.id) {
    return NextResponse.json({ error: "La primera canción cambió" }, { status: 409 })
  }
  const played = await markAsPlayed(first.id, streamerId, true)
  if (!played) {
    return NextResponse.json(
      { error: "Esa canción ya no está en la cola" },
      { status: 409 }
    )
  }

  return NextResponse.json({ ok: true, played: first })
}
