import { prisma } from "@/lib/prisma"

export interface PlayerSong {
  queueItemId: string
  youtubeId: string
  title: string
  channel: string
  thumbnail: string
  durationSec: number | null
  requesterName: string | null
  upNext: number
}

export async function getPlayerQueue(streamerId: string) {
  const [current] = await prisma.$queryRaw<PlayerSong[]>`
    SELECT item.id AS "queueItemId", song."youtubeId", song.title, song.channel,
           song.thumbnail, song."durationSec", item."requesterName",
           (count(*) OVER () - 1)::int AS "upNext"
    FROM "QueueItem" AS item
    JOIN "Song" AS song ON song.id = item."songId"
    WHERE item."streamerId" = ${streamerId}
    ORDER BY item.position, item.id
    LIMIT 1
  `
  return { current: current ?? null, upNext: current?.upNext ?? 0 }
}
