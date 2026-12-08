import { eq } from 'drizzle-orm';
import type { SignupMode } from '@pulseboard/shared';
import type { DB } from '../db/client';
import { appSettings } from '../db/schema';

export const SIGNUP_MODE_KEY = 'signup_mode';

export async function getSetting(db: DB, key: string): Promise<string | null> {
  const [row] = await db
    .select({ value: appSettings.value })
    .from(appSettings)
    .where(eq(appSettings.key, key))
    .limit(1);
  return row?.value ?? null;
}

export async function setSetting(db: DB, key: string, value: string): Promise<void> {
  const now = new Date().toISOString();
  await db
    .insert(appSettings)
    .values({ key, value, updatedAt: now })
    .onConflictDoUpdate({ target: appSettings.key, set: { value, updatedAt: now } });
}

export async function getSignupMode(db: DB): Promise<SignupMode> {
  const value = await getSetting(db, SIGNUP_MODE_KEY);
  return value === 'invite_only' || value === 'closed' ? value : 'open';
}

export async function setSignupMode(db: DB, mode: SignupMode): Promise<void> {
  await setSetting(db, SIGNUP_MODE_KEY, mode);
}
