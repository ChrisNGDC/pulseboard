import { eq } from 'drizzle-orm';
import type { SignupMode } from '@pulseboard/shared';
import type { DB } from '../db/client';
import { appSettings } from '../db/schema';

export const SIGNUP_MODE_KEY = 'signup_mode';

export function getSetting(db: DB, key: string): string | null {
  const row = db
    .select({ value: appSettings.value })
    .from(appSettings)
    .where(eq(appSettings.key, key))
    .get();
  return row?.value ?? null;
}

export function setSetting(db: DB, key: string, value: string): void {
  const now = new Date().toISOString();
  db.insert(appSettings)
    .values({ key, value, updatedAt: now })
    .onConflictDoUpdate({ target: appSettings.key, set: { value, updatedAt: now } })
    .run();
}

export function getSignupMode(db: DB): SignupMode {
  const value = getSetting(db, SIGNUP_MODE_KEY);
  return value === 'invite_only' || value === 'closed' ? value : 'open';
}

export function setSignupMode(db: DB, mode: SignupMode): void {
  setSetting(db, SIGNUP_MODE_KEY, mode);
}
