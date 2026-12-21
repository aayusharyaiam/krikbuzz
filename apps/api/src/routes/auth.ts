import type { FastifyInstance } from "fastify";
import { signToken } from "../auth/jwt.js";
import { hashPassword, verifyPassword } from "../auth/password.js";
import type { AppContext } from "../context.js";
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
    if (name.length < 2 || name.length > 40) {
      return reply.code(400).send({ error: "Name must be between 2 and 40 characters" });
    }

    // Role is never taken from the request body: every signup is a fan.
    let user;
    try {
      user = await store.createUser({
        email,
        passwordHash: hashPassword(password),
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
    const user = await store.findUserByEmail(email);
    if (!user || !verifyPassword(body.password, user.password_hash)) {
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

  app.get("/api/auth/me", { preHandler: guards.requireAuth }, async (request, reply) => {
    const row = await store.findUserById(request.user!.id);
    if (!row) return reply.code(401).send({ error: "Authentication required" });
    return reply.code(200).send({ user: mapUser(row) });
  });
}
