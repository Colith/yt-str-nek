import { prisma } from "@/lib/prisma"
import type { Prisma } from "@/lib/generated/prisma/client"
import { getVideoDetails, YoutubeVideoError, youtubeApiKeys } from "@/lib/youtube"

/** Comprueba si YouTube permite reproducir el video y guarda los datos nuevos. */
export async function upsertSong(youtubeId: string) {
  const existing = await prisma.song.findUnique({ where: { youtubeId } })
  if (youtubeApiKeys().length === 0) {
    if (existing) return existing
    throw new YoutubeVideoError("YOUTUBE_API_KEY no está configurada en el servidor", 503)
  }

  // La caché de YouTube caduca para detectar cambios de permisos incluso en
  // canciones que ya están en la base de datos.
  const details = await getVideoDetails(youtubeId)
  if (!details) return null
  if (existing) return existing

  return prisma.song.upsert({
    where: { youtubeId },
    create: {
      youtubeId: details.youtubeId,
      title: details.title,
      channel: details.channel,
      thumbnail: details.thumbnail,
      durationSec: details.durationSec,
    },
    update: {
      title: details.title,
      channel: details.channel,
      thumbnail: details.thumbnail,
      durationSec: details.durationSec,
    },
  })
}

/** Devuelve la siguiente posición libre en la cola de un streamer. */
export async function nextQueuePosition(streamerId: string, db: Prisma.TransactionClient = prisma): Promise<number> {
  const last = await db.queueItem.aggregate({
    where: { streamerId },
    _max: { position: true },
  })
  return (last._max.position || 0) + 1
}

/** Bloquea las escrituras de una cola hasta que termine la transacción. */
export function mutateQueue<T>(
  streamerId: string,
  mutate: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<T> {
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${streamerId} FOR UPDATE`
    return mutate(tx)
  })
}

export const queueItemInclude = {
  song: true,
  addedBy: { select: { id: true, username: true } },
} as const

export const queueOrder = [{ position: "asc" }, { id: "asc" }] satisfies Prisma.QueueItemOrderByWithRelationInput[]

export async function appendToQueue(
  streamerId: string,
  data: { songId: string; addedById: string; requesterName: string | null },
) {
  return mutateQueue(streamerId, async (tx) => {
    const count = await tx.queueItem.count({ where: { streamerId } })
    if (count >= MAX_QUEUE) return null
    return tx.queueItem.create({
      data: { ...data, streamerId, position: await nextQueuePosition(streamerId, tx) },
      include: queueItemInclude,
    })
  })
}

/** Renumera la cola de un streamer de forma contigua desde 1. */
export async function renumberQueue(
  streamerId: string,
  db: Prisma.TransactionClient = prisma,
): Promise<void> {
  await db.$executeRaw`
    UPDATE "QueueItem" AS item
    SET position = ordered.position
    FROM (
      SELECT id, row_number() OVER (ORDER BY position, id)::int AS position
      FROM "QueueItem"
      WHERE "streamerId" = ${streamerId}
    ) AS ordered
    WHERE item.id = ordered.id AND item.position <> ordered.position
  `
}

/**
 * Saca una canción de la cola y la apunta en el historial de su streamer.
 *
 * Devuelve false si ya no estaba en la cola. Va en una transacción y solo
 * apunta el historial si el borrado encontró la fila: si dos reproductores
 * abiertos terminan la misma canción a la vez, solo uno la avanza, y así ni se
 * salta la siguiente ni se duplica la entrada del historial.
 */
export async function markAsPlayed(
  queueItemId: string,
  streamerId: string,
  requireFirst = false,
): Promise<boolean> {
  return mutateQueue(streamerId, async (tx) => {
    const item = await tx.queueItem.findFirst({
      where: { streamerId, ...(requireFirst ? {} : { id: queueItemId }) },
      orderBy: queueOrder,
      include: { addedBy: { select: { username: true } } },
    })
    if (!item || item.id !== queueItemId) return false

    const removed = await tx.queueItem.deleteMany({ where: { id: item.id } })
    if (removed.count === 0) return false

    await tx.historyItem.create({
      data: {
        requesterName: item.requesterName,
        addedById: item.addedById,
        addedByName: item.addedBy?.username ?? null,
        songId: item.songId,
        streamerId,
      },
    })
    await renumberQueue(streamerId, tx)
    return true
  })
}

/** Máximo de canciones en la cola de cada streamer. */
export const MAX_QUEUE = 20
