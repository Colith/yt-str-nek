import { NextResponse } from "next/server"
import { requireRoles } from "@/lib/authorize"
import { PLAYER_ROLES } from "@/lib/session"
import { prisma } from "@/lib/prisma"
import { resolveStreamerId } from "@/lib/streamers"
import { getPlayerQueue } from "@/lib/player-queue"

export type { PlayerSong } from "@/lib/player-queue"

/**
 * Estado del reproductor de un streamer: la canción actual y cuántas van
 * detrás. No expone el resto de la cola.
 */
export async function GET(req: Request) {
  const guard = await requireRoles(PLAYER_ROLES)
  if (guard instanceof NextResponse) return guard
  const { session } = guard

  const params = new URL(req.url).searchParams
  const target = await resolveStreamerId(session, params.get("streamerId"))
  if (target instanceof NextResponse) return target
  const { streamerId } = target

  const includeVolume = params.get("includeVolume") !== "0"
  const [state, user] = await Promise.all([
    getPlayerQueue(streamerId),
    includeVolume ? prisma.user.findUnique({
      where: { id: session.id },
      select: { volume: true },
    }).catch((error) => {
      console.error("No se pudo leer el volumen guardado:", error)
      return null
    }) : null,
  ])

  return NextResponse.json(includeVolume ? { ...state, savedVolume: user?.volume ?? null } : state)
}
