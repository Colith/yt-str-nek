import { NextResponse } from "next/server"
import { requireRoles, PANEL_ACCESS_ROLES } from "@/lib/authorize"
import { prisma } from "@/lib/prisma"
import { appendToQueue, MAX_QUEUE, queueItemInclude, queueOrder, upsertSong } from "@/lib/songs"
import { resolveStreamerId } from "@/lib/streamers"
import { youtubeVideoError } from "@/lib/youtube"
import { addToQueueSchema } from "@/lib/validators"

export async function GET(req: Request) {
  const guard = await requireRoles(PANEL_ACCESS_ROLES)
  if (guard instanceof NextResponse) return guard

  const target = await resolveStreamerId(
    guard.session,
    new URL(req.url).searchParams.get("streamerId")
  )
  if (target instanceof NextResponse) return target

  const queue = await prisma.queueItem.findMany({
    where: { streamerId: target.streamerId },
    include: queueItemInclude,
    orderBy: queueOrder,
  })

  return NextResponse.json({ queue })
}

export async function POST(req: Request) {
  const guard = await requireRoles(PANEL_ACCESS_ROLES)
  if (guard instanceof NextResponse) return guard
  const { session } = guard

  const parsed = addToQueueSchema.safeParse(await req.json().catch(() => ({})))
  if (!parsed.success) {
    return NextResponse.json({ error: "Datos inválidos" }, { status: 400 })
  }

  const { youtubeId, requesterName } = parsed.data

  const target = await resolveStreamerId(session, parsed.data.streamerId)
  if (target instanceof NextResponse) return target
  const { streamerId } = target

  const queueCount = await prisma.queueItem.count({ where: { streamerId } })
  if (queueCount >= MAX_QUEUE) {
    return NextResponse.json(
      { error: `La cola está llena (máx. ${MAX_QUEUE} canciones)` },
      { status: 400 }
    )
  }

  let song
  try {
    song = await upsertSong(youtubeId)
  } catch (error) {
    const { message, status } = youtubeVideoError(error)
    return NextResponse.json({ error: message }, { status })
  }
  if (!song) {
    return NextResponse.json(
      { error: "No se encontró el video en YouTube" },
      { status: 404 }
    )
  }

  const item = await appendToQueue(streamerId, {
    requesterName: requesterName?.trim() || null,
    addedById: session.id,
    songId: song.id,
  })
  if (!item) {
    return NextResponse.json(
      { error: `La cola está llena (máx. ${MAX_QUEUE} canciones)` },
      { status: 400 }
    )
  }

  return NextResponse.json({ item }, { status: 201 })
}
