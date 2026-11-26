"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import { toast } from "sonner"
import { listenForQueueChanges, notifyQueueChange } from "@/lib/queue-events"
import { MAX_QUEUE, type HistoryItem, type QueueItem, type YoutubeResult } from "@/types"

interface QueueState {
  streamerId: string | null
  queue: QueueItem[]
  history: HistoryItem[]
}

const NO_QUEUE: QueueItem[] = []
const NO_HISTORY: HistoryItem[] = []

async function readResponse<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, { signal: AbortSignal.timeout(8000), ...init })
  const body = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(body.error || "La operación no se pudo completar")
  return body as T
}

function jsonPost(body: object): RequestInit {
  return {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  }
}

export function useQueue(streamerId: string | null) {
  const [state, setState] = useState<QueueState>({ streamerId: null, queue: [], history: [] })
  const [busyStreamerId, setBusyStreamerId] = useState<string | null>(null)
  const scopeRef = useRef<{
    streamerId: string | null
    version: number
    active: boolean
    dragging: boolean
    reading: boolean
    writing: boolean
    refreshPending: boolean
    showedLoadError: boolean
  } | null>(null)

  const loaded = state.streamerId === streamerId
  const queue = loaded ? state.queue : NO_QUEUE
  const history = loaded ? state.history : NO_HISTORY
  const query = `?streamerId=${encodeURIComponent(streamerId ?? "")}`

  const refresh = useCallback(async () => {
    const scope = scopeRef.current
    if (!streamerId || scope?.streamerId !== streamerId) return
    if (scope.dragging || scope.writing) {
      scope.refreshPending = true
      return
    }
    if (scope.reading) return
    const version = ++scope.version
    scope.reading = true
    try {
      const [qData, hData] = await Promise.all([
        readResponse<{ queue: QueueItem[] }>(`/api/queue${query}`),
        readResponse<{ history: HistoryItem[] }>(`/api/history${query}`),
      ])
      if (version !== scope.version || !scope.active) return
      scope.showedLoadError = false
      if (!Array.isArray(qData.queue) || !Array.isArray(hData.history)) throw new Error("Respuesta inválida")
      setState({ streamerId, queue: qData.queue, history: hData.history })
    } catch {
      if (version !== scope.version || !scope.active) return
      if (!scope.showedLoadError) toast.error("Error al cargar la cola")
      scope.showedLoadError = true
      setState((prev) =>
        prev.streamerId === streamerId ? prev : { streamerId, queue: [], history: [] }
      )
    } finally {
      if (version === scope.version) scope.reading = false
    }
  }, [streamerId, query])

  useEffect(() => {
    const scope = {
      streamerId, version: 0, active: true, dragging: false,
      reading: false, writing: false, refreshPending: false, showedLoadError: false,
    }
    scopeRef.current = scope
    // La primera actualización de estado ocurre tras resolver las peticiones.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void refresh()
    const unsubscribe = streamerId && listenForQueueChanges(streamerId, () => void refresh())
    return () => {
      scope.active = false
      scopeRef.current = null
      if (unsubscribe) unsubscribe()
    }
  }, [streamerId, refresh])

  type Scope = NonNullable<typeof scopeRef.current>

  function updateQueue(scope: Scope, update: (queue: QueueItem[]) => QueueItem[]) {
    if (!scope.active) return
    setState((prev) => prev.streamerId === streamerId ? { ...prev, queue: update(prev.queue) } : prev)
  }

  async function mutate(action: (scope: Scope, target: string) => Promise<void>, reconcile = false) {
    const scope = scopeRef.current
    if (!streamerId || scope?.streamerId !== streamerId || scope.writing) return
    scope.writing = true
    if (scope.reading) scope.refreshPending = true
    scope.reading = false
    scope.version++
    setBusyStreamerId(streamerId)
    let failed = false
    try {
      await action(scope, streamerId)
    } catch (error) {
      failed = true
      if (scope.active) toast.error(error instanceof Error ? error.message : "No se pudo guardar el cambio")
    } finally {
      scope.writing = false
      if (scope.active) {
        setBusyStreamerId(null)
        if (scope.refreshPending || reconcile || failed) {
          scope.refreshPending = false
          await refresh()
        }
      } else if (!scopeRef.current?.writing) {
        setBusyStreamerId((current) => current === streamerId ? null : current)
      }
    }
  }

  async function add(path: string, body: object, message: string) {
    if (!streamerId) return
    if (queue.length >= MAX_QUEUE) {
      toast.error(`La cola está llena (máx. ${MAX_QUEUE})`)
      return
    }
    await mutate(async (scope) => {
      const startedAt = Date.now()
      const { item } = await readResponse<{ item: QueueItem }>(path, jsonPost(body))
      if (item) {
        updateQueue(scope, (current) => current.some((entry) => entry.id === item.id)
          ? current
          : [...current, item])
      } else {
        scope.refreshPending = true
      }
      notifyQueueChange({ streamerId, added: item ? { id: item.id, at: startedAt } : undefined })
      if (scope.active) toast.success(message)
    })
  }

  function addSong(result: YoutubeResult, requester: string) {
    return add("/api/queue", {
      streamerId,
      youtubeId: result.youtubeId,
      requesterName: requester.trim() || undefined,
    }, "Añadida a la cola")
  }

  function reAddFromHistory(item: HistoryItem) {
    return add("/api/history", { id: item.id }, "Añadida de nuevo a la cola")
  }

  function removeItem(id: string) {
    return mutate(async (scope, target) => {
      await readResponse(`/api/queue/${id}`, { method: "DELETE" })
      updateQueue(scope, (current) => current.filter((item) => item.id !== id))
      notifyQueueChange({ streamerId: target })
      if (scope.active) toast.success("Eliminada de la cola")
    })
  }

  function playNext() {
    return mutate(async (scope, target) => {
      const queueItemId = queue[0]?.id
      await readResponse("/api/queue/next", jsonPost({ streamerId, queueItemId }))
      updateQueue(scope, (current) => current.filter((item) => item.id !== queueItemId))
      notifyQueueChange({ streamerId: target })
      if (scope.active) toast.success("Marcada como reproducida")
    }, true)
  }

  function reorder(items: QueueItem[]) {
    return mutate(async (scope, target) => {
      updateQueue(scope, () => items)
      try {
        const request = jsonPost({
          streamerId,
          previousIds: queue.map((entry) => entry.id),
          items: items.map((item, i) => ({ id: item.id, position: i + 1 })),
        })
        const response = await fetch("/api/queue/reorder", {
          ...request,
          signal: AbortSignal.timeout(8000),
        })
        const body = await response.json().catch(() => ({}))
        if (Array.isArray(body.queue)) updateQueue(scope, () => body.queue)
        if (!response.ok) throw new Error(body.error || "Error al reordenar")
      } catch (error) {
        updateQueue(scope, (current) => current === items ? queue : current)
        throw error
      }
      notifyQueueChange({ streamerId: target })
    })
  }

  function setDragging(dragging: boolean) {
    const scope = scopeRef.current
    if (scope?.streamerId !== streamerId || !scope) return
    scope.dragging = dragging
    if (dragging) {
      scope.version++
      if (scope.reading) scope.refreshPending = true
      scope.reading = false
    } else if (scope.refreshPending && !scope.writing) {
      scope.refreshPending = false
      void refresh()
    }
  }

  function clearHistory() {
    return mutate(async (scope) => {
      await readResponse(`/api/history${query}`, { method: "DELETE" })
      if (!scope.active) return
      setState((prev) => prev.streamerId === streamerId ? { ...prev, history: [] } : prev)
      toast.success("Historial borrado")
    })
  }

  return {
    queue,
    history,
    loading: streamerId !== null && !loaded,
    busy: streamerId !== null && busyStreamerId === streamerId,
    queueFull: queue.length >= MAX_QUEUE,
    addSong,
    removeItem,
    playNext,
    reorder,
    setDragging,
    reAddFromHistory,
    clearHistory,
    refresh,
  }
}
