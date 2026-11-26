import { NextResponse } from "next/server"
import { requireRoles, PANEL_ACCESS_ROLES } from "@/lib/authorize"
import { mutateQueue, queueItemInclude, queueOrder } from "@/lib/songs"
import { resolveStreamerId } from "@/lib/streamers"
import { reorderQueueSchema } from "@/lib/validators"

export async function POST(req: Request) {
  const guard = await requireRoles(PANEL_ACCESS_ROLES)
  if (guard instanceof NextResponse) return guard

  const parsed = reorderQueueSchema.safeParse(await req.json().catch(() => ({})))
  if (!parsed.success) {
    return NextResponse.json({ error: "Datos inválidos" }, { status: 400 })
  }

  const { items, previousIds } = parsed.data

  const target = await resolveStreamerId(guard.session, parsed.data.streamerId)
  if (target instanceof NextResponse) return target

  return mutateQueue(target.streamerId, async (tx) => {
    const current = await tx.queueItem.findMany({
      where: { streamerId: target.streamerId },
      orderBy: queueOrder,
      include: queueItemInclude,
    })
    const byId = new Map(current.map((item) => [item.id, item]))

    const ids = new Set(items.map((item) => item.id))
    const positions = new Set(items.map((item) => item.position))
    if (
      (previousIds && (previousIds.length !== current.length ||
        current.some((item, i) => item.id !== previousIds[i]))) ||
      ids.size !== current.length || ids.size !== items.length ||
      positions.size !== items.length ||
      items.some((item) => !byId.has(item.id) || item.position > items.length)
    ) {
      return NextResponse.json(
        { error: "El orden recibido no coincide con la cola actual", queue: current },
        { status: 409 }
      )
    }

    const ordered = [...items].sort((a, b) => a.position - b.position)
    for (const { id, position } of ordered) {
      if (byId.get(id)?.position !== position) {
        await tx.queueItem.update({ where: { id }, data: { position } })
      }
    }

    const queue = ordered.map(({ id, position }) => ({ ...byId.get(id), position }))
    return NextResponse.json({ ok: true, queue })
  })
}
