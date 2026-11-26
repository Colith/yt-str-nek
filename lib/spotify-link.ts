/** Reconoce el dominio oficial incluso cuando el enlace apunta a otro contenido. */
export function parseSpotifyUrl(value: string): URL | null {
  try {
    const url = new URL(value.trim())
    return url.protocol === "https:" && url.host === "open.spotify.com" &&
      !url.username && !url.password ? url : null
  } catch {
    return null
  }
}

export function spotifyTrackId(url: URL): string | null {
  const match = url.pathname.match(/^\/(?:intl-[a-zA-Z-]+\/)?track\/([a-zA-Z0-9]{22})\/?$/)
  return match?.[1] ?? null
}
