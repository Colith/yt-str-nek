import { NextResponse } from "next/server"
import { z } from "zod"
import { PANEL_ACCESS_ROLES, requireRoles } from "@/lib/authorize"
import { parseSpotifyUrl, spotifyTrackId } from "@/lib/spotify-link"
import { searchYoutube, youtubeApiKeys, youtubeSearchError } from "@/lib/youtube"

const requestSchema = z.object({ url: z.string().trim().max(2048) })
const trackSchema = z.object({
  title: z.string().trim().min(1),
  author_name: z.string().trim().optional(),
})

export async function POST(request: Request) {
  const guard = await requireRoles(PANEL_ACCESS_ROLES)
  if (guard instanceof NextResponse) return guard

  const body = requestSchema.safeParse(await request.json().catch(() => null))
  const url = body.success ? parseSpotifyUrl(body.data.url) : null
  const id = url && spotifyTrackId(url)
  if (!id) {
    return NextResponse.json({ error: "Pega el enlace de una canción de Spotify." }, { status: 400 })
  }
  if (youtubeApiKeys().length === 0) {
    return NextResponse.json(
      { error: "Configura YOUTUBE_API_KEY para buscar la canción en YouTube." },
      { status: 503 }
    )
  }

  const endpoint = new URL("https://open.spotify.com/oembed")
  endpoint.searchParams.set("url", `https://open.spotify.com/track/${id}`)
  let track: z.infer<typeof trackSchema>
  try {
    const response = await fetch(endpoint, {
      redirect: "error",
      next: { revalidate: 3600 },
      signal: AbortSignal.timeout(6000),
    })
    if (response.status === 404) {
      return NextResponse.json({ error: "Spotify no encontró esa canción." }, { status: 404 })
    }
    if (response.status === 429) {
      return NextResponse.json(
        { error: "Spotify está limitando las solicitudes. Intenta más tarde." },
        { status: 429 }
      )
    }
    if (!response.ok) throw new Error("Spotify no devolvió los datos de la canción")
    track = trackSchema.parse(await response.json())
  } catch {
    return NextResponse.json(
      { error: "No se pudo cargar la canción de Spotify. Intenta de nuevo." },
      { status: 502 }
    )
  }

  const q = [track.title, track.author_name, "audio"].filter(Boolean).join(" ")
  try {
    const results = await searchYoutube(q)
    return NextResponse.json({ title: track.title, results })
  } catch (error) {
    const { message, status } = youtubeSearchError(error)
    return NextResponse.json({ error: message }, { status })
  }
}
