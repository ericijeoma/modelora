// D-073: what is sent to Resend, and how its failures come back.
import { describe, expect, it } from 'vitest';

import { RESEND_FROM, RESEND_URL, resendSender, type FetchLike } from './resend.ts';

const EMAIL = { subject: 'Modelora: an idea from a visitor', text: 'A bakery, please.', replyTo: 'ada@example.com' };

function recorder(answer: () => Promise<Response>): { fetch: FetchLike; calls: { input: string; init: Parameters<FetchLike>[1] }[] } {
  const calls: { input: string; init: Parameters<FetchLike>[1] }[] = [];
  return {
    calls,
    fetch: (input, init) => {
      calls.push({ input, init });
      return answer();
    },
  };
}

describe('sending through Resend (D-073)', () => {
  it('posts the email as plain text to the maintainer, with the key in the header and the reply address', async () => {
    const { fetch, calls } = recorder(() => Promise.resolve(new Response('{"id":"x"}', { status: 200 })));
    const send = resendSender({ apiKey: 're_test_key', to: 'owner@example.com', fetch });
    expect(await send(EMAIL)).toEqual({ sent: true });
    const [call] = calls;
    expect(call?.input).toBe(RESEND_URL);
    expect(call?.init.method).toBe('POST');
    expect(call?.init.headers).toEqual({ authorization: 'Bearer re_test_key', 'content-type': 'application/json' });
    expect(JSON.parse(call?.init.body ?? '{}')).toEqual({ from: RESEND_FROM, to: ['owner@example.com'], subject: EMAIL.subject, text: EMAIL.text, reply_to: 'ada@example.com' });
    expect(call?.init.signal).toBeInstanceOf(AbortSignal);
  });

  it('leaves the reply address out when the visitor gave none', async () => {
    const { fetch, calls } = recorder(() => Promise.resolve(new Response('{}', { status: 200 })));
    await resendSender({ apiKey: 'k', to: 'owner@example.com', fetch })({ ...EMAIL, replyTo: null });
    expect(JSON.parse(calls[0]?.init.body ?? '{}')).not.toHaveProperty('reply_to');
  });

  it('turns a refusal, no connection and no answer in time into a failed outcome with no address in it', async () => {
    const refused = await resendSender({ apiKey: 'k', to: 'owner@example.com', fetch: () => Promise.resolve(new Response('{"message":"owner@example.com is not allowed"}', { status: 403 })) })(EMAIL);
    expect(refused).toEqual({ sent: false, reason: 'resend: answered 403' });
    const unreachable = await resendSender({ apiKey: 'k', to: 'o@example.com', fetch: () => Promise.reject(new TypeError('fetch failed')) })(EMAIL);
    expect(unreachable).toEqual({ sent: false, reason: 'resend: unreachable' });
    const slow = await resendSender({ apiKey: 'k', to: 'o@example.com', timeoutMs: 20, fetch: (_input, init) => new Promise((_done, failed) => init.signal.addEventListener('abort', () => { failed(init.signal.reason as Error); })) })(EMAIL);
    expect(slow).toEqual({ sent: false, reason: 'resend: no answer in time' });
  });
});
