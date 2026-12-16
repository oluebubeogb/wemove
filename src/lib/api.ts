import { NextResponse, type NextRequest } from "next/server";
import { ZodError } from "zod";

export class ApiError extends Error {
  status: number;
  details?: unknown;
  constructor(status: number, message: string, details?: unknown) {
    super(message);
    this.status = status;
    this.details = details;
  }
}

export const badRequest = (message: string, details?: unknown) => new ApiError(400, message, details);
export const unauthorized = (message = "Sign in required") => new ApiError(401, message);
export const forbidden = (message = "You do not have permission for this action") => new ApiError(403, message);
export const notFound = (message = "Not found") => new ApiError(404, message);
export const conflict = (message: string) => new ApiError(409, message);

export function errorResponse(err: unknown): Response {
  if (err instanceof ApiError) {
    return NextResponse.json({ error: err.message, details: err.details }, { status: err.status });
  }
  if (err instanceof ZodError) {
    return NextResponse.json(
      { error: "Invalid input", details: err.issues.map((i) => ({ path: i.path.join("."), message: i.message })) },
      { status: 400 }
    );
  }
  // Postgres unique violation
  const pgErr = err as { code?: string; detail?: string; constraint?: string; message?: string };
  if (pgErr?.code === "23505") {
    return NextResponse.json({ error: "This record already exists", details: pgErr.constraint || pgErr.detail }, { status: 409 });
  }
  if (pgErr?.code === "23514") {
    return NextResponse.json({ error: "Constraint check failed", details: pgErr.constraint || pgErr.message }, { status: 400 });
  }
  console.error("[api] unhandled error:", err);
  return NextResponse.json({ error: "Unexpected server error" }, { status: 500 });
}

type Handler<C> = (req: NextRequest, ctx: C) => Promise<Response | Record<string, unknown> | unknown[]>;

/** Wrap a route handler with consistent JSON and error handling. */
export function api<C = unknown>(handler: Handler<C>) {
  return async (req: NextRequest, ctx: C): Promise<Response> => {
    try {
      const data = await handler(req, ctx);
      if (data instanceof Response) return data;
      return NextResponse.json(data ?? { ok: true });
    } catch (err) {
      return errorResponse(err);
    }
  };
}

export async function readJson(req: NextRequest): Promise<Record<string, unknown>> {
  try {
    const body = await req.json();
    if (!body || typeof body !== "object") return {};
    return body as Record<string, unknown>;
  } catch {
    return {};
  }
}

export function clientIp(req: NextRequest): string | undefined {
  return (
    req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    req.headers.get("x-real-ip") ||
    undefined
  );
}
