import { env } from '../../config/env.js';
import { logger } from '../../config/logger.js';
import { AppError } from '../../common/errors/appError.js';

// Voice questions for Ask Melma: Sarvam AI (https://docs.sarvam.ai) turns a short recording into
// text. The recording is only passed through; it is never written to disk or the database.

const TIMEOUT_MS = 25_000;

export const speechEnabled = (): boolean => Boolean(env.SARVAM_API_KEY);

/** Browsers record WebM (Chrome, Edge, Firefox) or MP4 (Safari); the type may carry a codec suffix. */
const EXTENSIONS: Record<string, string> = {
  'audio/webm': 'webm',
  'video/webm': 'webm',
  'audio/mp4': 'm4a',
  'audio/ogg': 'ogg',
  'audio/wav': 'wav',
};
const baseType = (mimeType: string): string => mimeType.split(';')[0].trim().toLowerCase();
export const isSupportedAudio = (mimeType: string): boolean => baseType(mimeType) in EXTENSIONS;

/** Sarvam takes its own key header; a gateway such as APIMAN takes its app password as a Bearer token. */
export const sarvamAuthHeader = (base: string, key: string): Record<string, string> =>
  new URL(base).hostname === 'api.sarvam.ai' ? { 'api-subscription-key': key } : { Authorization: `Bearer ${key}` };

/**
 * Text of a recording (30 seconds at most), always in English: the speaker may use Tamil, English
 * or another Indian language, but incident records and patient names are stored in English script,
 * so an English question is what finds them.
 */
export const transcribe = async (audio: Buffer, mimeType: string): Promise<string> => {
  const type = baseType(mimeType);
  const form = new FormData();
  form.append('file', new Blob([new Uint8Array(audio)], { type }), `question.${EXTENSIONS[type]}`);
  form.append('model', env.SARVAM_STT_MODEL);
  form.append('mode', 'translate');
  form.append('language_code', 'unknown'); // detect it

  let status: number;
  let body: any;
  try {
    const res = await fetch(`${env.SARVAM_BASE_URL.replace(/\/+$/, '')}/speech-to-text`, {
      method: 'POST',
      headers: sarvamAuthHeader(env.SARVAM_BASE_URL, env.SARVAM_API_KEY),
      body: form,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    status = res.status;
    body = await res.json().catch(() => null);
  } catch (err: any) {
    logger.warn({ detail: String(err?.message) }, 'Voice question: Sarvam could not be reached');
    throw new AppError('The voice service did not respond. Please try again, or type your question.', 503, 'SPEECH_UNAVAILABLE');
  }

  if (status === 200) {
    const text = String(body?.transcript ?? '').trim();
    if (!text) throw new AppError("I couldn't hear any words. Please try again, closer to the microphone.", 422, 'SPEECH_EMPTY');
    return text;
  }
  // For the server log only: the user gets a plain message
  logger.warn({ status, detail: body?.error?.message }, 'Voice question: Sarvam refused the recording');
  if (status === 400 || status === 422) {
    throw new AppError("That recording couldn't be understood. Please try again.", 422, 'SPEECH_REJECTED');
  }
  if (status === 402 || status === 429) {
    throw new AppError('The voice service has reached its usage limit. Please type your question for now.', 503, 'SPEECH_QUOTA');
  }
  throw new AppError('Voice is not available right now. Please type your question.', 502, 'SPEECH_UNAVAILABLE');
};
