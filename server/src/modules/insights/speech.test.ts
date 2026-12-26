import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { env } from '../../config/env.js';
import { isSupportedAudio, sarvamAuthHeader, speechEnabled, transcribe } from './speech.js';

const reply = (status: number, body: unknown) => {
  const mock = vi.fn(async (_url: string, _init: any) => new Response(JSON.stringify(body), { status }));
  vi.stubGlobal('fetch', mock);
  return mock;
};

describe('voice questions', () => {
  beforeEach(() => {
    env.SARVAM_API_KEY = 'k';
  });
  afterEach(() => {
    env.SARVAM_API_KEY = '';
    vi.unstubAllGlobals();
  });

  it('is off without a key', () => {
    expect(speechEnabled()).toBe(true);
    env.SARVAM_API_KEY = '';
    expect(speechEnabled()).toBe(false);
  });

  it("uses Sarvam's key header only for Sarvam itself", () => {
    expect(sarvamAuthHeader('https://api.sarvam.ai', 'k')).toEqual({ 'api-subscription-key': 'k' });
    expect(sarvamAuthHeader('https://gateway.test/sarvam/app', 'k')).toEqual({ Authorization: 'Bearer k' });
  });

  it('accepts what browsers record, with or without a codec suffix', () => {
    expect(isSupportedAudio('audio/webm;codecs=opus')).toBe(true);
    expect(isSupportedAudio('audio/mp4')).toBe(true);
    expect(isSupportedAudio('application/pdf')).toBe(false);
  });

  it('sends the recording for an English transcript with the language detected', async () => {
    const mock = reply(200, { transcript: ' Which incidents are open? ', language_code: 'ta-IN' });
    expect(await transcribe(Buffer.from('abc'), 'audio/webm;codecs=opus')).toBe('Which incidents are open?');
    const [url, init] = mock.mock.calls[0];
    expect(url).toBe('https://api.sarvam.ai/speech-to-text');
    expect(init.body.get('mode')).toBe('translate');
    expect(init.body.get('language_code')).toBe('unknown');
    expect(init.body.get('file').type).toBe('audio/webm');
    expect(init.body.get('file').name).toBe('question.webm');
    expect(await init.body.get('file').text()).toBe('abc');
  });

  it.each([
    [200, { transcript: '' }, 'SPEECH_EMPTY'],
    [400, {}, 'SPEECH_REJECTED'],
    [403, { error: { message: 'secret provider detail' } }, 'SPEECH_UNAVAILABLE'],
    [429, {}, 'SPEECH_QUOTA'],
  ])('explains a %i reply in plain words', async (status, body, errorCode) => {
    reply(status, body);
    const err: any = await transcribe(Buffer.from('abc'), 'audio/mp4').catch((e) => e);
    expect(err.errorCode).toBe(errorCode);
    expect(JSON.stringify([err.message, err.details])).not.toContain('secret');
  });
});
