import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { POST } from "@/app/api/spotify/resolve/route"
import { prisma } from "@/lib/prisma"
import { resetDatabase, signInAsNew } from "../../helpers/factories"
import { jsonRequest, readJson } from "../../helpers/http"
import { mockYoutubeApi } from "../../helpers/youtube"

beforeEach(resetDatabase)
afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

const track = "4cOdK2wGLETKBW3PvgPWqT"
const resolve = (url: string) => POST(jsonRequest("/api/spotify/resolve", "POST", { url }))

describe("POST /api/spotify/resolve", () => {
  it("normaliza un enlace de canción y devuelve opciones empotrables de YouTube", async () => {
    await signInAsNew("mod")
    const youtube = mockYoutubeApi([{ id: "official", title: "Audio oficial" }])
    const fetchMock = vi.fn(async (input: string | URL) => {
      const url = new URL(input)
      if (url.hostname === "open.spotify.com") {
        expect(url.pathname).toBe("/oembed")
        expect(url.searchParams.get("url")).toBe(`https://open.spotify.com/track/${track}`)
        return Response.json({ title: "La canción", author_name: "Artista" })
      }
      return youtube(input)
    })
    vi.stubGlobal("fetch", fetchMock)

    const res = await resolve(`https://open.spotify.com/intl-es/track/${track}?si=compartido`)
    expect(res.status).toBe(200)
    expect(await readJson(res)).toMatchObject({
      title: "La canción",
      results: [{ youtubeId: "official", title: "Audio oficial", durationSec: 200 }],
    })
    const request = new URL(youtube.mock.calls[0][0].toString())
    expect(request.searchParams.get("q")).toBe("La canción Artista audio")
    expect(request.searchParams.get("videoEmbeddable")).toBe("true")
    expect(await prisma.queueItem.count()).toBe(0)
  })

  it("requiere sesión y rechaza álbumes, enlaces externos e IDs inválidos sin consultar proveedores", async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal("fetch", fetchMock)
    expect((await resolve(`https://open.spotify.com/track/${track}`)).status).toBe(401)

    await signInAsNew("streamer")
    for (const url of [
      `https://open.spotify.com/album/${track}`,
      `https://open.spotify.com.example.org/track/${track}`,
      "https://open.spotify.com/track/incorrecto",
    ]) {
      expect((await resolve(url)).status).toBe(400)
    }

    vi.stubEnv("YOUTUBE_API_KEY", "")
    vi.stubEnv("YOUTUBE_API_KEY_2", "")
    expect((await resolve(`https://open.spotify.com/track/${track}`)).status).toBe(503)
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
