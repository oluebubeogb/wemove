import { NextResponse, type NextRequest } from "next/server";

const PROTECTED = ["/app", "/driver", "/fleet", "/group", "/safety", "/government", "/partner", "/admin"];

/** Fast cookie check for portal routes. The portal layout still verifies the session against the database. */
export function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl;
  if (!PROTECTED.some((p) => pathname === p || pathname.startsWith(p + "/"))) return NextResponse.next();
  if (!req.cookies.get("wm_session")?.value) {
    const url = req.nextUrl.clone();
    url.pathname = "/login";
    url.search = `?next=${encodeURIComponent(pathname)}`;
    return NextResponse.redirect(url);
  }
  return NextResponse.next();
}

export const config = {
  matcher: ["/app/:path*", "/app", "/driver/:path*", "/driver", "/fleet/:path*", "/fleet", "/group/:path*", "/group", "/safety/:path*", "/safety", "/government/:path*", "/government", "/partner/:path*", "/partner", "/admin/:path*", "/admin"],
};
