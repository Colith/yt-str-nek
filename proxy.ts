import { NextResponse, type NextRequest } from "next/server"
// Importa lib/session y no lib/auth a propósito: así el proxy no arrastra
// Prisma. Aquí solo se hace una comprobación optimista del token; cada ruta
// y cada API vuelven a validar la sesión y el rol por su cuenta.
import { SESSION_COOKIE, verifySessionToken } from "@/lib/session"

export async function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl
  const origin = request.nextUrl.origin
  const session = await verifySessionToken(request.cookies.get(SESSION_COOKIE)?.value)

  if (!session) {
    const url = new URL("/login", origin)
    // Con la ruta y sus parámetros: al entrar se vuelve justo a la página
    // que se quería abrir, no a una versión sin la cola seleccionada.
    url.searchParams.set("callbackUrl", pathname + request.nextUrl.search)
    return NextResponse.redirect(url)
  }

  return NextResponse.next()
}

export const config = {
  matcher: [
    "/mod/:path*",
    "/player/:path*",
    "/users/:path*",
    "/settings/:path*",
  ],
}