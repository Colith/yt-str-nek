const QUEUE_EVENT = "ytstrnek.queue"
let senderId: string | undefined

export interface QueueChange {
  streamerId: string
  added?: { id: string; at: number }
}

export function notifyQueueChange(change: QueueChange) {
  try {
    senderId ??= crypto.randomUUID()
    const channel = new BroadcastChannel(QUEUE_EVENT)
    channel.postMessage({ ...change, senderId })
    channel.close()
  } catch {
    // El sondeo sigue activo cuando el navegador no ofrece BroadcastChannel.
  }
}

export function listenForQueueChanges(streamerId: string, listener: (change: QueueChange) => void) {
  if (typeof BroadcastChannel === "undefined") return
  const channel = new BroadcastChannel(QUEUE_EVENT)
  channel.onmessage = ({ data }: MessageEvent<QueueChange & { senderId: string }>) => {
    if (data?.streamerId === streamerId && data.senderId !== senderId) listener(data)
  }
  return () => channel.close()
}
