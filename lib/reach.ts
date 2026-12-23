/**
 * Telling "the server said no" from "the server was never reached".
 *
 * Accounts live on the server, so logging in, signing up and picking a username
 * need a connection. The raw error for a missing one is "Network request
 * failed", which tells nobody what to do.
 */
export const NEEDS_CONNECTION = "You need to be online for this. Check your connection and try again.";

type AnyError = { message: string; name?: string; status?: number; code?: string };

export function isUnreachable(error: AnyError): boolean {
  return error.name === 'AuthRetryableFetchError'
    || /network request failed|fetch failed|failed to fetch|unable to resolve host/i.test(error.message);
}

/** What to show for an error from Supabase. */
export function errorText(error: AnyError): string {
  return isUnreachable(error) ? NEEDS_CONNECTION : error.message;
}
