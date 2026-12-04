import { NextResponse } from "next/server";
import { cookies } from "next/headers";

// Revoke the backend session, then clear the auth cookie.
export const dynamic = "force-dynamic";

const BACKEND =
  process.env.BACKEND_INTERNAL_URL ||
  process.env.NEXT_PUBLIC_API_BASE ||
  "http://localhost:8000";

export async function POST() {
  const token = (await cookies()).get("kapsel_token")?.value;
  if (token) {
    try {
      const res = await fetch(`${BACKEND}/api/v1/auth/logout`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "x-forwarded-proto": "https" },
        cache: "no-store",
      });
      if (!res.ok) {
        return NextResponse.json({ detail: "Gagal mencabut sesi. Coba keluar lagi." }, { status: 502 });
      }
    } catch {
      return NextResponse.json({ detail: "Backend tidak terjangkau. Coba keluar lagi." }, { status: 502 });
    }
  }
  const out = NextResponse.json({ ok: true });
  out.headers.set("Cache-Control", "no-store");
  out.cookies.set({
    name: "kapsel_token",
    value: "",
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: 0,
  });
  return out;
}
