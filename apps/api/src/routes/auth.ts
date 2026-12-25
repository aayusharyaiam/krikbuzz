import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { signToken } from "../auth/jwt.js";
import { hashPassword, verifyPassword } from "../auth/password.js";
import type { AppContext } from "../context.js";
import { SlidingWindowLimiter } from "../realtime/rate-limit.js";
import { mapUser, UniqueViolationError } from "../db/store.js";

interface SignupBody {
  email: string;
  password: string;
  name: string;
}

interface LoginBody {
  email: string;
  password: string;
}

const signupSchema = {
  body: {
    type: "object",
    required: ["email", "password", "name"],
    properties: {
      email: { type: "string" },
      password: { type: "string" },
      name: { type: "string" },
    },
  },
} as const;

const loginSchema = {
  body: {
    type: "object",
    required: ["email", "password"],
    properties: {
      email: { type: "string" },
      password: { type: "string" },
    },
  },
} as const;

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function registerAuthRoutes(app: FastifyInstance, ctx: AppContext): void {
  const { store, config, guards } = ctx;
  /** Ten wrong passwords per account and address in five minutes. */
  const failedLogins = new SlidingWindowLimiter(10, 5 * 60_000);
  /**
   * Addresses can be spoofed or rotated, so guesses at one account are also
   * capped overall. Higher, so that a stranger cannot easily lock a fan out.
   */
  const failedByAccount = new SlidingWindowLimiter(50, 5 * 60_000);
  const signups = new SlidingWindowLimiter(100, 60_000);
  const decoyHash = hashPassword(randomUUID());

  app.post("/api/auth/signup", { schema: signupSchema }, async (request, reply) => {
    const body = request.body as SignupBody;
    const email = body.email.trim().toLowerCase();
    const name = body.name.trim();
    const password = body.password;

    if (!EMAIL_PATTERN.test(email) || email.length > 254) {
      return reply.code(400).send({ error: "Enter a valid email address" });
    }
    if (password.length < 8) {
      return reply.code(400).send({ error: "Password must be at least 8 characters" });
    }
    if (password.length > 200) {
      return reply.code(400).send({ error: "Password is too long" });
    }
    if (name.length < 1 || name.length > 40) {
      return reply.code(400).send({ error: "Name must be between 1 and 40 characters" });
    }

    if (!signups.check(request.ip).allowed) {
      reply.header("Retry-After", "60");
      return reply.code(429).send({ error: "Too many new accounts from here. Try again in a minute.", code: "rate_limited" });
    }

    // Role is never taken from the request body: every signup is a fan.
    let user;
    try {
      user = await store.createUser({
        email,
        passwordHash: await hashPassword(password),
        name,
        role: "fan",
      });
    } catch (error) {
      if (error instanceof UniqueViolationError) {
        return reply.code(409).send({ error: "An account with this email already exists" });
      }
      throw error;
    }

    const token = signToken(
      { sub: user.id, role: user.role, email: user.email, name: user.name },
      config.jwtSecret,
      config.jwtTtlSeconds,
    );
    return reply.code(201).send({ token, user });
  });

  app.post("/api/auth/login", { schema: loginSchema }, async (request, reply) => {
    const body = request.body as LoginBody;
    const email = body.email.trim().toLowerCase();
    const attemptKey = `${request.ip}:${email}`;
    const retryAfterMs = Math.max(failedLogins.blockedFor(attemptKey), failedByAccount.blockedFor(email));
    if (retryAfterMs > 0) {
      const seconds = Math.ceil(retryAfterMs / 1000);
      reply.header("Retry-After", String(seconds));
      return reply.code(429).send({
        error: `Too many failed sign-in attempts. Try again in ${seconds}s.`,
        code: "rate_limited",
        retryAfterMs,
      });
    }
    const user = await store.findUserByEmail(email);
    // Always verify something, so response time does not reveal which emails exist.
    const valid = await verifyPassword(body.password, user?.password_hash ?? (await decoyHash));
    if (!user || !valid) {
      failedLogins.check(attemptKey);
      failedByAccount.check(email);
      return reply.code(401).send({ error: "Invalid email or password" });
    }
    const publicUser = mapUser(user);
    const token = signToken(
      { sub: user.id, role: user.role, email: user.email, name: user.name },
      config.jwtSecret,
      config.jwtTtlSeconds,
    );
    return reply.code(200).send({ token, user: publicUser });
  });

  app.get("/api/auth/me", { onRequest: guards.requireAuth }, async (request, reply) => {
    const row = await store.findUserById(request.user!.id);
    if (!row) return reply.code(401).send({ error: "Authentication required" });
    return reply.code(200).send({ user: mapUser(row) });
  });
}
