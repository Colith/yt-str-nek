import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { GET as streamers } from "@/app/api/streamers/route"
import { POST as resolve } from "@/app/api/youtube/resolve/route"
import { GET as search } from "@/app/api/youtube/search/route"
import { prisma } from "@/lib/prisma"
import { createUser, resetDatabase, signInAsNew } from "../../helpers/factories"
import { getRequest, jsonRequest, readJson } from "../../helpers/http"
import { signOut } from "../../helpers/session"
import { mockYoutubeApi } from "../../helpers/youtube"

beforeEach(resetDatabase)
afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

const find = (q?: string) =>
  search(getRequest(`/api/youtube/search${q === undefined ? "" : `?q=${encodeURIComponent(q)}`}`))
const byUrl = (body: unknown) => resolve(jsonRequest("/api/youtube/resolve", "POST", body))

describe("GET /api/youtube/search", () => {
  it("sin sesión responde 401 sin gastar cuota; un streamer sí busca", async () => {
    signOut()
    const fetchMock = mockYoutubeApi([{ id: "a" }])

    expect((await find("algo")).status).toBe(401)
    // Sin sesión no se gasta cuota de la API
    expect(fetchMock).not.toHaveBeenCalled()

    await signInAsNew("streamer")
    expect((await find("algo")).status).toBe(200)
  })

  it("devuelve los resultados de YouTube", async () => {
    await signInAsNew("mod")
    mockYoutubeApi([{ id: "a", title: "Uno", duration: "PT1M" }])

    const body = await readJson(await find("  uno  "))

    expect(body.results).toEqual([
      {
        youtubeId: "a",
        title: "Uno",
        channel: "Canal",
        thumbnail: "https://img.test/a.jpg",
        durationSec: 60,
      },
    ])
  })

  it("con menos de 2 caracteres no consulta a YouTube", async () => {
    await signInAsNew("mod")
    const fetchMock = mockYoutubeApi([{ id: "a" }])

    expect(await readJson(await find())).toEqual({ results: [] })
    expect(await readJson(await find("a"))).toEqual({ results: [] })
    expect(await readJson(await find("   "))).toEqual({ results: [] })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it("traduce la cuota agotada, el fallo genérico y la falta de clave", async () => {
    await signInAsNew("mod")

    mockYoutubeApi([], { failSearch: "quota" })
    const quota = await find("algo")
    expect(quota.status).toBe(429)
    expect((await readJson(quota)).error).toMatch(/cuota/i)

    mockYoutubeApi([], { failSearch: "http" })
    expect((await find("algo")).status).toBe(502)

    vi.stubEnv("YOUTUBE_API_KEY", "")
    expect((await find("algo")).status).toBe(503)
  })
})

describe("POST /api/youtube/resolve", () => {
  it("sin sesión responde 401; un streamer también resuelve enlaces", async () => {
    signOut()
    expect((await byUrl({ url: "https://youtu.be/abc" })).status).toBe(401)

    await signInAsNew("streamer")
    mockYoutubeApi([{ id: "abc" }])
    expect((await byUrl({ url: "https://youtu.be/abc" })).status).toBe(200)
  })

  it("convierte un enlace en los datos del vídeo sin guardarlo en la cola", async () => {
    await signInAsNew("mod")
    mockYoutubeApi([{ id: "abc", title: "Por enlace" }])

    const res = await byUrl({ url: "https://www.youtube.com/watch?v=abc&t=10s" })

    expect(res.status).toBe(200)
    expect((await readJson(res)).video).toMatchObject({ youtubeId: "abc", title: "Por enlace" })
    expect(await prisma.queueItem.count()).toBe(0)
    expect(await prisma.song.count()).toBe(1)
  })

  it("rechaza un enlace cuando YouTube no permite insertarlo", async () => {
    await signInAsNew("mod")
    const id = "cMdGfJm4fqI"
    mockYoutubeApi([{ id, embeddable: false }])
    const response = await byUrl({ url: `https://youtu.be/${id}?si=compartido` })
    expect(response.status).toBe(422)
    expect((await readJson(response)).error).toContain("otra versión")
    expect(await prisma.song.count()).toBe(0)
  })

  it("rechaza lo que no es un enlace de YouTube", async () => {
    await signInAsNew("mod")
    mockYoutubeApi([{ id: "abc" }])

    expect((await byUrl({})).status).toBe(400)
    expect((await byUrl({ url: "   " })).status).toBe(400)
    expect((await byUrl({ url: "https://vimeo.com/123" })).status).toBe(400)
  })

  it("responde 404 si el vídeo no existe, 502 si YouTube falla y 503 sin API key", async () => {
    await signInAsNew("mod")
    mockYoutubeApi([])
    expect((await byUrl({ url: "https://youtu.be/no-existe" })).status).toBe(404)

    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("sin red")))
    expect((await byUrl({ url: "https://youtu.be/abc" })).status).toBe(502)

    vi.stubEnv("YOUTUBE_API_KEY", "")
    expect((await byUrl({ url: "https://youtu.be/abc" })).status).toBe(503)
  })
})

describe("GET /api/streamers", () => {
  it("sin sesión responde 401", async () => {
    signOut()
    expect((await streamers()).status).toBe(401)
  })

  it("admin y mod reciben todos los streamers; un streamer, solo a sí mismo", async () => {
    const a = await createUser("streamer", "primera")
    const b = await createUser("streamer", "segunda")
    const all = [
      { id: a.id, username: "primera" },
      { id: b.id, username: "segunda" },
    ]

    await signInAsNew("admin")
    expect((await readJson(await streamers())).streamers).toEqual(all)
    await signInAsNew("mod")
    expect((await readJson(await streamers())).streamers).toEqual(all)

    const me = await signInAsNew("streamer", "tercera")
    expect((await readJson(await streamers())).streamers).toEqual([
      { id: me.id, username: "tercera" },
    ])
  })
})
