/**
 * getSession that does not leave people waiting without a connection.
 *
 * A login is renewed every hour. When that is due and there is no connection,
 * Supabase keeps trying for up to half a minute and then answers "nobody is
 * logged in". On a phone in flight mode that was a blank screen, followed by
 * the app treating its own user as a guest.
 *
 * Here the login on the phone counts until the server has really refused it.
 * Requests made with it fail like any other request without a connection, and
 * the renewal goes on in the background.
 */
import type { AuthError, Session } from '@supabase/supabase-js';

type Answer = { data: { session: Session | null }; error: AuthError | null };

/** How long a renewal may keep someone waiting before the stored login is used. */
const WAIT_MS = 2500;
/** After a failed renewal, do not wait again for this long. */
const REMEMBER_MS = 30_000;
/** Supabase renews a little early; the same margin is used here. */
const MARGIN_MS = 90_000;

const refused = (e: AuthError | null) => !!e && e.name !== 'AuthRetryableFetchError';

export function patientSession(
  ask: () => Promise<any>,
  readStored: () => Promise<string | null>,
): () => Promise<Answer> {
  let renewing: Promise<Answer> | null = null;
  let failedAt = 0;

  return async () => {
    let stored: Session | null = null;
    try {
      stored = JSON.parse((await readStored()) ?? 'null');
    } catch { /* unreadable: Supabase decides */ }

    const due = !!stored?.user && !!stored.expires_at
      && stored.expires_at * 1000 - Date.now() < MARGIN_MS;
    if (!due) return ask();

    renewing ??= (ask() as Promise<Answer>)
      .then(a => { failedAt = a.data.session ? 0 : Date.now(); return a; })
      .finally(() => { renewing = null; });

    const wait = Date.now() - failedAt < REMEMBER_MS ? 0 : WAIT_MS;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const answer = await Promise.race([
      renewing.catch(() => null),
      new Promise<null>(r => { timer = setTimeout(() => r(null), wait); }),
    ]);
    clearTimeout(timer);

    // Renewed, signed out, or turned down by the server: that is the truth.
    if (answer && (answer.data.session || !answer.error || refused(answer.error))) return answer;
    if (!answer && wait > 0) failedAt = Date.now();
    return { data: { session: stored }, error: null };
  };
}
