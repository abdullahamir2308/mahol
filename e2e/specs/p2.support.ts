/**
 * Helpers for the W2.8 whole-journey specs (`p2.flows.spec.ts`). Brand-new accounts with a finished
 * profile (onboarding through the real `complete_onboarding` RPC, as a person would), a client acting as
 * them (RLS applies, no service role), and the REST calls the specs use to prove "not in any API".
 */
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { createFreshUser, deleteFreshUser, type FreshUser } from "../fixtures/auth";
import { adminClient, localSupabase } from "../fixtures/supabase";
import type { Actor } from "./_w15/supabase";

export interface Person extends Actor {
  user: FreshUser;
  firstName: string;
  /** "Aisha E." as the app shows it to other people. */
  displayName: string;
}

/** A fresh onboarded account in `cityId`, signed in on a supabase-js client of its own. */
export async function person(input: {
  cityId: string;
  gender: "female" | "male";
  firstName: string;
}): Promise<Person> {
  const user = await createFreshUser();
  const { url, publishableKey } = localSupabase();
  const client = createClient(url, publishableKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const signedIn = await client.auth.signInWithPassword({
    phone: user.phone,
    password: user.password,
  });
  if (signedIn.error) throw signedIn.error;
  const interests = await adminClient().from("interests").select("id").limit(3);
  if (interests.error) throw interests.error;
  const onboarded = await client.rpc("complete_onboarding", {
    p_first_name: input.firstName,
    p_last_initial: "E",
    p_gender: input.gender,
    p_is_adult: true,
    p_city_id: input.cityId,
    p_interest_ids: (interests.data ?? []).map((row) => row.id as string),
    p_locale: "en",
  });
  if (onboarded.error) throw onboarded.error;
  return {
    client,
    userId: user.id,
    user,
    firstName: input.firstName,
    displayName: `${input.firstName} E.`,
  };
}

export async function removePersons(...people: Array<Person | undefined>): Promise<void> {
  for (const p of people) if (p) await deleteFreshUser(p.user);
}

/**
 * A raw PostgREST read as this person (their JWT, the publishable key): what any script holding a
 * session could do without the app. Returns the parsed JSON body and the HTTP status.
 */
export async function restAs(
  client: SupabaseClient | null,
  path: string,
  init: { method?: "GET" | "POST"; body?: unknown } = {},
): Promise<{ status: number; body: unknown; text: string }> {
  const { url, publishableKey } = localSupabase();
  const token = client ? (await client.auth.getSession()).data.session?.access_token : undefined;
  const response = await fetch(`${url}/rest/v1/${path}`, {
    method: init.method ?? "GET",
    headers: {
      apikey: publishableKey,
      authorization: `Bearer ${token ?? publishableKey}`,
      "content-type": "application/json",
    },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
  const text = await response.text();
  let body: unknown = null;
  try {
    body = JSON.parse(text);
  } catch {
    // not JSON (an empty body): `text` still says what came back
  }
  return { status: response.status, body, text };
}
