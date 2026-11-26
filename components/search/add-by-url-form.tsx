"use client"

import { useEffect, useRef, useState } from "react"
import { toast } from "sonner"
import { Link2, Loader2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { parseSpotifyUrl } from "@/lib/spotify-link"
import type { LinkedTrackResults } from "@/types"

export function AddByUrlForm({
  onResolved,
  disabled,
}: {
  onResolved: (track: LinkedTrackResults) => void
  disabled: boolean
}) {
  const [url, setUrl] = useState("")
  const [loading, setLoading] = useState(false)
  const requestRef = useRef<AbortController | null>(null)
  useEffect(() => () => {
    requestRef.current?.abort()
  }, [])

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (requestRef.current || disabled) return
    const request = new AbortController()
    requestRef.current = request
    setLoading(true)
    try {
      const spotify = Boolean(parseSpotifyUrl(url))
      const res = await fetch(spotify ? "/api/spotify/resolve" : "/api/youtube/resolve", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url }),
        signal: request.signal,
      })
      const data = await res.json()
      if (request.signal.aborted) return
      if (!res.ok || data.error) {
        toast.error(data.error || "Error al procesar la URL")
      } else {
        if (spotify) {
          onResolved({ source: "spotify", title: data.title, results: data.results })
        } else {
          onResolved({ source: "youtube", video: data.video })
          toast.success("Video cargado")
        }
      }
    } catch {
      if (!request.signal.aborted) toast.error("Error al procesar la URL")
    } finally {
      requestRef.current = null
      if (!request.signal.aborted) setLoading(false)
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <Link2 className="h-4 w-4 text-primary" />
          Añadir por enlace
        </CardTitle>
        <CardDescription>Pega un enlace de YouTube o Spotify</CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={handleSubmit} className="space-y-3">
          <Input
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            aria-label="Enlace de YouTube o Spotify"
            placeholder="https://…"
            type="url"
            required
          />
          <Button type="submit" variant="secondary" className="w-full" disabled={loading || disabled}>
            {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : "Cargar enlace"}
          </Button>
        </form>
      </CardContent>
    </Card>
  )
}