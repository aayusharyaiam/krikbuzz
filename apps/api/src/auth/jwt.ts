import { createHmac, timingSafeEqual } from "node:crypto";
import type { Role } from "@krikbuzz/shared";

export interface TokenPayload {
  sub: string;
  role: Role;
  email: string;
  name: string;
  iat: number;
  exp: number;
}

const encode = (value: string | Buffer): string => Buffer.from(value).toString("base64url");

function sign(data: string, secret: string): string {
  return createHmac("sha256", secret).update(data).digest("base64url");
}

/** Minimal HS256 JWT implementation (no dependency, constant-time compare). */
export function signToken(
  payload: Omit<TokenPayload, "iat" | "exp">,
  secret: string,
  ttlSeconds: number,
): string {
  const now = Math.floor(Date.now() / 1000);
  const body: TokenPayload = { ...payload, iat: now, exp: now + ttlSeconds };
  const header = encode(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const claims = encode(JSON.stringify(body));
  const signature = sign(`${header}.${claims}`, secret);
  return `${header}.${claims}.${signature}`;
}

export function verifyToken(token: string, secret: string): TokenPayload | null {
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const [header, claims, signature] = parts as [string, string, string];
  try {
    const expected = Buffer.from(sign(`${header}.${claims}`, secret));
    const actual = Buffer.from(signature);
    if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) return null;

    const decodedHeader = JSON.parse(Buffer.from(header, "base64url").toString("utf8")) as {
      alg?: string;
    };
    if (decodedHeader.alg !== "HS256") return null;

    const payload = JSON.parse(Buffer.from(claims, "base64url").toString("utf8")) as TokenPayload;
    if (
      typeof payload.sub !== "string" ||
      typeof payload.exp !== "number" ||
      typeof payload.iat !== "number" ||
      payload.exp <= Math.floor(Date.now() / 1000)
    ) {
      return null;
    }
    if (payload.role !== "fan" && payload.role !== "admin") return null;
    return payload;
  } catch {
    return null;
  }
}
