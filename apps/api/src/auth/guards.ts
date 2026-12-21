import type { FastifyReply, FastifyRequest } from "fastify";
import type { Role } from "@krikbuzz/shared";
import type { Store } from "../db/store.js";
import { verifyToken } from "./jwt.js";

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  role: Role;
}

declare module "fastify" {
  interface FastifyRequest {
    user: AuthUser | null;
  }
}

function bearerToken(request: FastifyRequest): string | null {
  const header = request.headers.authorization;
  if (!header) return null;
  const [scheme, value] = header.split(" ");
  if (!scheme || scheme.toLowerCase() !== "bearer" || !value) return null;
  return value.trim();
}

export async function resolveUser(
  request: FastifyRequest,
  store: Store,
  secret: string,
): Promise<AuthUser | null> {
  const token = bearerToken(request);
  if (!token) return null;
  const payload = verifyToken(token, secret);
  if (!payload) return null;
  // Re-read the user so role changes and deleted accounts take effect immediately.
  const user = await store.findUserById(payload.sub);
  if (!user) return null;
  return { id: user.id, email: user.email, name: user.name, role: user.role };
}

export function createGuards(store: Store, secret: string) {
  const requireAuth = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const user = await resolveUser(request, store, secret);
    if (!user) {
      await reply.code(401).send({ error: "Authentication required" });
      return;
    }
    request.user = user;
  };

  const requireAdmin = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const user = await resolveUser(request, store, secret);
    if (!user) {
      await reply.code(401).send({ error: "Authentication required" });
      return;
    }
    if (user.role !== "admin") {
      await reply.code(403).send({ error: "Admin role required" });
      return;
    }
    request.user = user;
  };

  return { requireAuth, requireAdmin };
}
