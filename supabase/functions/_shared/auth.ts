// For Edge Functions called by a signed-in person: resolve the caller from their own access token.
import { createClient } from "npm:@supabase/supabase-js@2.45.4";
import type { Db } from "./form.ts";

export type UserDb = (authorization: string) => Db;
export const userDbFromEnv: UserDb = authorization => createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!,
  { auth: { persistSession: false }, global: { headers: { Authorization: authorization } } });

// Returns the caller's user id, or null when the token is missing/invalid.
export async function callerId(req: Request, userDb: UserDb): Promise<{ id: string; db: Db } | null> {
  const authorization = req.headers.get("authorization") ?? "";
  if (!/^Bearer \S+$/.test(authorization)) return null;
  const db = userDb(authorization);
  const { data, error } = await db.auth.getUser(authorization.slice(7));
  if (error || !data?.user?.id) return null;
  return { id: data.user.id, db };
}
