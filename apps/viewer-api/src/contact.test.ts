// D-073: the contact form's endpoint. Every refusal, the robot's field, the rate limit, a failed
// send, and that nothing a visitor writes or the maintainer's address leaks into an answer.
import { ApiErrorSchema, ContactReceiptSchema } from '@modelora/contracts/published';
import { createMemoryLogger } from '@modelora/utilities';
import { describe, expect, it } from 'vitest';

import { CONTACT_MAX_BYTES, CONTACT_RATE, contactRoute, emailOf, senderOf, type OutgoingEmail, type SendOutcome } from './contact.ts';
import { environmentHandler } from './environment.ts';
import { createHandler } from './handler.ts';
import type { PublishedReader } from './reader.ts';

const URL_OF = 'https://modelora.example/api/v1/contact';
const GOOD = { kind: 'idea', message: 'The village could use a bakery by the square.', name: 'Ada', email: 'ada@example.com', website: '' };

function setup(outcome: SendOutcome = { sent: true }): { route: (request: Request) => Promise<Response>; sent: OutgoingEmail[]; log: () => string; clock: { now: number } } {
  const sent: OutgoingEmail[] = [];
  const memory = createMemoryLogger();
  const clock = { now: Date.parse('2026-12-14T10:00:00Z') };
  const route = contactRoute({
    send: (email) => {
      sent.push(email);
      return Promise.resolve(outcome);
    },
    logger: memory.logger,
    now: () => clock.now,
  });
  return { route, sent, log: memory.text, clock };
}

function post(body: unknown, headers: Record<string, string> = {}): Request {
  return new Request(URL_OF, { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.7', ...headers }, body: typeof body === 'string' ? body : JSON.stringify(body) });
}

async function errorOf(response: Response): Promise<string> {
  return ApiErrorSchema.parse(await response.json()).error.code;
}

describe('the contact endpoint (D-073)', () => {
  it('emails a good message as plain text, with the reply address, and answers that it was sent', async () => {
    const { route, sent } = setup();
    const response = await route(post(GOOD));
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(ContactReceiptSchema.parse(await response.json())).toEqual({ sent: true });
    expect(sent).toEqual([emailOf({ ...GOOD, kind: 'idea' })]);
    expect(sent[0]?.replyTo).toBe('ada@example.com');
    expect(sent[0]?.text).toContain('The village could use a bakery by the square.');
    expect(sent[0]?.subject).toBe('Modelora: an idea from a visitor');
  });

  it('keeps what the visitor wrote out of the subject, and says so when no name or address was given', () => {
    const email = emailOf({ kind: 'problem', message: 'Subject: injected\r\nBcc: someone', name: '', email: '', website: '' });
    expect(email.subject).toBe('Modelora: a problem from a visitor');
    expect(email.replyTo).toBeNull();
    expect(email.text).toContain('someone who left no name');
    expect(email.text).toContain('No reply address was given.');
  });

  it('refuses anything but a POST of JSON, and a body that is too long', async () => {
    const { route, sent } = setup();
    const got = await route(new Request(URL_OF));
    expect(got.status).toBe(405);
    expect(got.headers.get('allow')).toBe('POST');
    expect((await route(post(GOOD, { 'content-type': 'text/plain' }))).status).toBe(415);
    expect((await route(post({ ...GOOD, message: 'x'.repeat(CONTACT_MAX_BYTES) }))).status).toBe(413);
    expect((await route(post(GOOD, { 'content-length': String(CONTACT_MAX_BYTES + 1) }))).status).toBe(413);
    expect(sent).toEqual([]);
  });

  it.each([
    ['text that is not JSON', '{not json'],
    ['a message that is too short', { ...GOOD, message: 'hi there' }],
    ['a message of spaces', { ...GOOD, message: ' '.repeat(40) }],
    ['a kind it does not know', { ...GOOD, kind: 'complaint' }],
    ['a reply address that is not an email address', { ...GOOD, email: 'not an address' }],
    ['a field it does not know', { ...GOOD, admin: true }],
    ['a missing field', { kind: 'idea', message: GOOD.message }],
  ])('refuses %s with a 400, and sends nothing', async (_name, body) => {
    const { route, sent } = setup();
    const response = await route(post(body));
    expect(response.status).toBe(400);
    expect(await errorOf(response)).toBe('bad_request');
    expect(sent).toEqual([]);
  });

  it('tells a robot that filled in the hidden field that it worked, and sends nothing', async () => {
    const { route, sent, log } = setup();
    const response = await route(post({ ...GOOD, website: 'https://spam.example' }));
    expect(response.status).toBe(200);
    expect(sent).toEqual([]);
    expect(log()).toContain('contact.robot');
  });

  it('allows a few messages from one address in ten minutes, then asks it to wait, and lets other addresses through', async () => {
    const { route, sent, clock } = setup();
    for (let index = 0; index < CONTACT_RATE.messages; index += 1) expect((await route(post(GOOD))).status).toBe(200);
    const held = await route(post(GOOD));
    expect(held.status).toBe(429);
    expect(await errorOf(held)).toBe('rate_limited');
    expect(held.headers.get('retry-after')).toBe('600');
    expect((await route(post(GOOD, { 'x-forwarded-for': '198.51.100.2, 10.0.0.1' }))).status).toBe(200);
    clock.now += CONTACT_RATE.windowMs;
    expect((await route(post(GOOD))).status).toBe(200);
    expect(sent).toHaveLength(CONTACT_RATE.messages + 2);
  });

  it('says the message could not be sent when the email service fails, and logs why without the message', async () => {
    const { route, log } = setup({ sent: false, reason: 'resend: answered 500' });
    const response = await route(post(GOOD));
    expect(response.status).toBe(503);
    expect(await errorOf(response)).toBe('unavailable');
    expect(log()).toContain('resend: answered 500');
    expect(log()).not.toContain('bakery');
    expect(log()).not.toContain('ada@example.com');
  });

  it('takes the visitor\'s address from the first hop the host names', () => {
    expect(senderOf(new Request(URL_OF, { headers: { 'x-forwarded-for': ' 203.0.113.7 , 10.0.0.1' } }))).toBe('203.0.113.7');
    expect(senderOf(new Request(URL_OF, { headers: { 'x-real-ip': '198.51.100.9' } }))).toBe('198.51.100.9');
    expect(senderOf(new Request(URL_OF))).toBe('unknown');
  });
});

describe('the contact endpoint in the API (D-073)', () => {
  const reader = {} as PublishedReader;
  const quiet = createMemoryLogger().logger;

  it('answers at /api/v1/contact only, and 503 when the form is not set up', async () => {
    const off = createHandler({ reader, logger: quiet, contact: null });
    const response = await off(post(GOOD));
    expect(response.status).toBe(503);
    expect(await errorOf(response)).toBe('unavailable');
    const { route, sent } = setup();
    const on = createHandler({ reader, logger: quiet, contact: route });
    expect((await on(post(GOOD))).status).toBe(200);
    expect((await on(new Request('https://modelora.example/api/v1/contact/more', { method: 'POST', body: '{}', headers: { 'content-type': 'application/json' } }))).status).toBe(405);
    expect(sent).toHaveLength(1);
  });

  it('is set up only when both the key and the address are in the environment, and never shows either', async () => {
    const lines: string[] = [];
    const sink = { write: (line: string) => lines.push(line) };
    const halfway = environmentHandler({ RESEND_API_KEY: 'resend-key-that-must-not-leak' }, sink);
    expect((await halfway(post(GOOD))).status).toBe(503);

    const sent: OutgoingEmail[] = [];
    const set = environmentHandler({ RESEND_API_KEY: 'resend-key-that-must-not-leak', CONTACT_TO: 'owner-planted@example.com' }, sink, { send: (email) => (sent.push(email), Promise.resolve({ sent: false, reason: 'refused for resend-key-that-must-not-leak and owner-planted@example.com' })) });
    const response = await set(post(GOOD));
    expect(response.status).toBe(503);
    const text = await response.text();
    expect(text).not.toContain('owner-planted');
    expect(lines.join('\n')).not.toContain('resend-key-that-must-not-leak');
    expect(lines.join('\n')).not.toContain('owner-planted@example.com');
    expect(sent).toHaveLength(1);
  });
});
