import type { AppConfig } from "../config.js";
import { hashPassword, verifyPassword } from "../auth/password.js";
import { UniqueViolationError, type Store } from "./store.js";

/**
 * Create the admin on first boot, and keep its password in line with
 * ADMIN_PASSWORD afterwards so that changing the variable really rotates it.
 */
export async function seedAdmin(store: Store, cfg: AppConfig): Promise<void> {
  if (!cfg.admin.password) {
    console.warn("[seed] ADMIN_PASSWORD is not set; not creating or updating an admin in production.");
    return;
  }
  const existing = await store.findUserByEmail(cfg.admin.email);
  if (existing) {
    if (existing.role !== "admin") {
      console.warn(`[seed] ${cfg.admin.email} already exists as a fan; not promoting automatically.`);
    } else if (!(await verifyPassword(cfg.admin.password, existing.password_hash))) {
      await store.updatePasswordHash(existing.id, await hashPassword(cfg.admin.password));
      console.log(`[seed] updated the password of ${cfg.admin.email} from ADMIN_PASSWORD`);
    }
    return;
  }
  try {
    await store.createUser({
      email: cfg.admin.email,
      passwordHash: await hashPassword(cfg.admin.password),
      name: cfg.admin.name,
      role: "admin",
    });
    console.log(`[seed] created admin account ${cfg.admin.email}`);
  } catch (error) {
    // Another instance booting at the same time got there first.
    if (!(error instanceof UniqueViolationError)) throw error;
  }
}
