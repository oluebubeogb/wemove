import { NextResponse, type NextRequest } from "next/server";
import { applyAdminAllowList, audit, rowToAuthUser, setSessionCookie } from "@/lib/auth";
import { query, one } from "@/lib/db";
import { shortCode } from "@/lib/ids";

export async function GET(req: NextRequest) {
  const appUrl = process.env.APP_URL || "http://localhost:3000";
  const url = new URL(req.url);
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  const cookieState = req.cookies.get("wm_oauth_state")?.value;
  if (!code || !state || state !== cookieState) {
    return NextResponse.redirect(`${appUrl}/login?error=google_state`);
  }
  try {
    const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        code,
        client_id: process.env.GOOGLE_CLIENT_ID || "",
        client_secret: process.env.GOOGLE_CLIENT_SECRET || "",
        redirect_uri: `${appUrl}/api/auth/google/callback`,
        grant_type: "authorization_code",
      }),
    });
    const token = (await tokenRes.json()) as { access_token?: string };
    if (!token.access_token) return NextResponse.redirect(`${appUrl}/login?error=google_token`);
    const infoRes = await fetch("https://www.googleapis.com/oauth2/v3/userinfo", {
      headers: { Authorization: `Bearer ${token.access_token}` },
    });
    const info = (await infoRes.json()) as { sub: string; email?: string; name?: string; email_verified?: boolean };
    if (!info.sub || !info.email) return NextResponse.redirect(`${appUrl}/login?error=google_profile`);

    type GoogleUserRow = Parameters<typeof rowToAuthUser>[0] & { google_id: string | null };
    let userRow = await one<GoogleUserRow>("SELECT * FROM users WHERE google_id = $1 OR lower(email) = $2 LIMIT 1", [info.sub, info.email.toLowerCase()]);
    if (!userRow) {
      let username = info.email.split("@")[0].toLowerCase().replace(/[^a-z0-9_.-]/g, "");
      if (await one("SELECT 1 FROM users WHERE username = $1", [username])) username = `${username}${shortCode(3).toLowerCase()}`;
      const inserted = await query<{ id: string }>(
        "INSERT INTO users (username, email, google_id, full_name, roles, email_verified) VALUES ($1,$2,$3,$4,$5,TRUE) RETURNING id",
        [username, info.email.toLowerCase(), info.sub, info.name || username, ["passenger"]]
      );
      await applyAdminAllowList(inserted.rows[0].id, username, info.email.toLowerCase());
      await query("INSERT INTO consent_records (user_id, type, version) VALUES ($1,'terms','2026-12'), ($1,'privacy','2026-12') ON CONFLICT DO NOTHING", [inserted.rows[0].id]);
      userRow = await one<GoogleUserRow>("SELECT * FROM users WHERE id = $1", [inserted.rows[0].id]);
    } else if (!userRow.google_id) {
      await query("UPDATE users SET google_id = $2, email_verified = TRUE WHERE id = $1", [userRow.id, info.sub]);
    }
    if (!userRow || !userRow.is_active) return NextResponse.redirect(`${appUrl}/login?error=inactive`);
    const user = rowToAuthUser(userRow);
    await setSessionCookie(user);
    await audit(user.id, "auth.google", "user", user.id);
    const home = user.roles.includes("admin") ? "/admin" : user.roles.includes("driver") ? "/driver" : user.roles.includes("safety_desk") ? "/safety" : user.roles.includes("government") ? "/government" : user.roles.includes("fleet_owner") ? "/fleet" : user.roles.includes("employer") ? "/group" : user.roles.includes("partner") ? "/partner" : "/app";
    const res = NextResponse.redirect(`${appUrl}${home}`);
    res.cookies.delete("wm_oauth_state");
    return res;
  } catch (err) {
    console.error("[auth/google] callback failed", err);
    return NextResponse.redirect(`${appUrl}/login?error=google_failed`);
  }
}
