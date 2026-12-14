import { env } from '../../config/env.js';
import { logger } from '../../config/logger.js';

// WAHA (WhatsApp HTTP API, WEBJS engine) — the backup sender when WATI refuses a
// message. It has no approved templates, so the text of the WATI template (see
// docs/whatsapp-template.md) is sent as a normal text message. WhatsApp only
// allows free text to someone who wrote in during the last 24 hours, so WAHA can
// still be refused; the failure is then reported like a WATI failure.

export const wahaConfigured = (): boolean => Boolean(env.WAHA_API_KEY && env.WAHA_API_ENDPOINT);

/** Waits between two WAHA sends: WhatsApp treats a burst from one number as spam and can ban it. */
const MIN_GAP_MS = 60_000;

let queue: Promise<unknown> = Promise.resolve();
let lastSentAt = 0;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * One message per minute, one at a time. The first message goes at once; each
 * later message waits until a minute has passed since the previous one.
 */
function enqueue<T>(task: () => Promise<T>): Promise<T> {
  const run = queue.then(async () => {
    const wait = lastSentAt + MIN_GAP_MS - Date.now();
    if (lastSentAt && wait > 0) await sleep(wait);
    try {
      return await task();
    } finally {
      lastSentAt = Date.now();
    }
  });
  queue = run.catch(() => undefined);
  return run;
}

/** Sends plain text through WAHA. Throws with the reason if WAHA refuses it. */
export const sendWahaText = (to: string, text: string): Promise<void> =>
  enqueue(async () => {
    const base = env.WAHA_API_ENDPOINT.replace(/\/+$/, '');
    // WAHA chat ids are <country code><number>@c.us, digits only.
    const chatId = /@/.test(to) ? to : `${to.replace(/\D/g, '')}@c.us`;
    const res = await fetch(`${base}/api/sendText`, {
      method: 'POST',
      headers: { 'X-Api-Key': env.WAHA_API_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({ session: env.WAHA_SESSION, chatId, text }),
      signal: AbortSignal.timeout(60_000),
    });
    const body = await res.text().catch(() => '');
    if (!res.ok) {
      logger.error({ status: res.status, body: body.slice(0, 500) }, '❌ WAHA send failed');
      let reason = `WAHA responded ${res.status}`;
      try {
        const parsed = JSON.parse(body);
        reason = parsed?.message || parsed?.error || reason;
      } catch {
        /* not JSON */
      }
      throw new Error(String(reason).slice(0, 300));
    }
  });
