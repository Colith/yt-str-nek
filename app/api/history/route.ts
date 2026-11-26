import { NextResponse } from "next/server"
import { requireRoles, PANEL_ACCESS_ROLES } from "@/lib/authorize"
import { prisma } from "@/lib/prisma"
import { appendToQueue, MAX_QUEUE, upsertSong } from "@/lib/songs"
import { canAccessStreamer, resolveStreamerId } from "@/lib/streamers"
import { youtubeVideoError } from "@/lib/youtube"

export async function GET(req: Request) {
  const guard = await requireRoles(PANEL_ACCESS_ROLES)
  if (guard instanceof NextResponse) return guard

  const target = await resolveStreamerId(
    guard.session,
    new URL(req.url).searchParams.get("streamerId")
  )
  if (target instanceof NextResponse) return target

  const history = await prisma.historyItem.findMany({
    where: { streamerId: target.streamerId },
    include: {
      song: true,
    },
    orderBy: {
      playedAt: "desc",
    },
    take: 20,
  })

  return NextResponse.json({ history })
}

/** Reañade una canción del historial al final de la cola del mismo streamer. */
export async function POST(req: Request) {
  const guard = await requireRoles(PANEL_ACCESS_ROLES)
  if (guard instanceof NextResponse) return guard
  const { session } = guard

  const body = await req.json().catch(() => ({}))
  const historyId = typeof body.id === "string" ? body.id : null
  if (!historyId) {
    return NextResponse.json({ error: "Canción no indicada" }, { status: 400 })
  }

  const historyItem = await prisma.historyItem.findUnique({
    where: { id: historyId },
    include: { song: { select: { youtubeId: true } } },
  })
  // La canción vuelve a la cola de la que salió, y solo si la sesión puede
  // tocar esa cola: un streamer no reañade del historial de otro.
  if (!historyItem || !canAccessStreamer(session, historyItem.streamerId)) {
    return NextResponse.json({ error: "La canción no está en el historial" }, { status: 404 })
  }

  const { streamerId } = historyItem
  const queueCount = await prisma.queueItem.count({ where: { streamerId } })
  if (queueCount >= MAX_QUEUE) {
    return NextResponse.json(
      { error: `La cola está llena (máx. ${MAX_QUEUE} canciones)` },
      { status: 400 }
    )
  }

  try {
    if (!await upsertSong(historyItem.song.youtubeId)) {
      return NextResponse.json({ error: "El video ya no está disponible en YouTube." }, { status: 404 })
    }
  } catch (error) {
    const { message, status } = youtubeVideoError(error)
    return NextResponse.json({ error: message }, { status })
  }

  const item = await appendToQueue(streamerId, {
    requesterName: historyItem.requesterName,
    addedById: session.id,
    songId: historyItem.songId,
  })
  if (!item) {
    return NextResponse.json(
      { error: `La cola está llena (máx. ${MAX_QUEUE} canciones)` },
      { status: 400 }
    )
  }

  return NextResponse.json({ item }, { status: 201 })
}

/**
 * Vacía el historial de un streamer.
 *
 * Solo borra el historial: la cola no se toca. Si el caller no dice nada, se
 * borra entero; con ?id= se borra una entrada concreta.
 */
export async function DELETE(req: Request) {
  const guard = await requireRoles(PANEL_ACCESS_ROLES)
  if (guard instanceof NextResponse) return guard

  const url = new URL(req.url)
  const target = await resolveStreamerId(guard.session, url.searchParams.get("streamerId"))
  if (target instanceof NextResponse) return target
  const { streamerId } = target

  const id = url.searchParams.get("id")

  if (id) {
    const removed = await prisma.historyItem.deleteMany({ where: { id, streamerId } })
    if (removed.count === 0) {
      return NextResponse.json(
        { error: "Esa canción no está en el historial" },
        { status: 404 }
      )
    }
    return NextResponse.json({ ok: true, removed: removed.count })
  }

  const removed = await prisma.historyItem.deleteMany({ where: { streamerId } })
  return NextResponse.json({ ok: true, removed: removed.count })
}
