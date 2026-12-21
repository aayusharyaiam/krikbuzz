import type { AppConfig } from "../config.js";
import { hashPassword } from "../auth/password.js";
import type { Store } from "./store.js";

/** Create the seeded admin on first boot. Role is assigned server-side only. */
export function seedAdmin(store: Store, cfg: AppConfig): void {
  const existing = store.findUserByEmail(cfg.admin.email);
  if (existing) {
    if (existing.role !== "admin") {
      console.warn(
        `[seed] ${cfg.admin.email} already exists as a fan; not promoting automatically.`,
      );
    }
    return;
  }
  store.createUser({
    email: cfg.admin.email,
    passwordHash: hashPassword(cfg.admin.password),
    name: cfg.admin.name,
    role: "admin",
  });
  console.log(`[seed] created admin account ${cfg.admin.email}`);
}
