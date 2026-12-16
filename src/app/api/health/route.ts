import { NextResponse } from "next/server";
import { one } from "@/lib/db";
import { pingRedis } from "@/lib/redis";
import { pingSmartSos } from "@/lib/smart-sos";

export async function GET() {
  let db = false;
  try {
    db = !!(await one("SELECT 1 AS ok"));
  } catch {
    db = false;
  }
  const sos = await pingSmartSos();
  const redis = await pingRedis();
  return NextResponse.json(
    { ok: db, service: "wemove", db, redis, smartSos: sos, time: new Date().toISOString() },
    { status: db ? 200 : 503 }
  );
}
