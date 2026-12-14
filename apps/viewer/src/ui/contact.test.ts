// D-073: the contact panel. It sends what the visitor wrote, refuses too little, says how it went,
// and never shows the maintainer's address.
import type { ContactMessage } from '@modelora/contracts/published';
import { describe, expect, it } from 'vitest';

import { DataError, DataClient, type FetchLike } from '../data/client.ts';
import { CONTACT_THANKS, contactPanel, problemOf } from './contact.ts';

/** Lets every promise that is ready run. */
async function settle(): Promise<void> {
  for (let turn = 0; turn < 5; turn += 1) await Promise.resolve();
}

function mounted(send: (message: ContactMessage) => Promise<void>): { panel: HTMLElement; sent: ContactMessage[] } {
  const sent: ContactMessage[] = [];
  const panel = contactPanel({
    send: (message) => {
      sent.push(message);
      return send(message);
    },
  });
  document.body.replaceChildren(panel);
  return { panel, sent };
}

function fill(panel: HTMLElement, values: { message?: string; name?: string; email?: string; kind?: string; website?: string }): void {
  const set = (selector: string, value: string | undefined): void => {
    const found = panel.querySelector<HTMLInputElement | HTMLTextAreaElement>(selector);
    if (found !== null && value !== undefined) found.value = value;
  };
  set('#contact-message', values.message);
  set('#contact-name', values.name);
  set('#contact-email', values.email);
  set('#contact-website', values.website);
  if (values.kind !== undefined) {
    const radio = panel.querySelector<HTMLInputElement>(`input[name="kind"][value="${values.kind}"]`);
    if (radio !== null) radio.checked = true;
  }
}

const submit = (panel: HTMLElement): void => {
  panel.querySelector('form')?.dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }));
};
const status = (panel: HTMLElement): string => panel.querySelector('#contact-status')?.textContent ?? '';

describe('the contact panel (D-073)', () => {
  it('labels every field, groups the kinds under a legend, and shows no address of the maintainer', () => {
    const { panel } = mounted(() => Promise.resolve());
    for (const id of ['contact-message', 'contact-name', 'contact-email', 'contact-kind-problem', 'contact-kind-idea', 'contact-kind-other']) {
      expect(panel.querySelector(`label[for="${id}"]`)?.textContent, id).not.toBe('');
    }
    expect(panel.querySelector('fieldset legend')?.textContent).toBe('What is it about?');
    expect(panel.querySelector<HTMLInputElement>('input[value="idea"]')?.checked).toBe(true);
    expect(panel.textContent).toContain('nothing is stored on this site');
    expect(panel.querySelector('a[href^="mailto:"]')).toBeNull();
    // The field for robots: out of the tab order and hidden from screen readers.
    expect(panel.querySelector('.contact-trap')?.getAttribute('aria-hidden')).toBe('true');
    expect(panel.querySelector('#contact-website')?.getAttribute('tabindex')).toBe('-1');
  });

  it('sends what was written, trimmed, with the kind chosen, then thanks the visitor', async () => {
    const { panel, sent } = mounted(() => Promise.resolve());
    fill(panel, { message: '  The fog hides the market stalls.  ', name: ' Ada ', email: 'ada@example.com', kind: 'problem' });
    submit(panel);
    expect(status(panel)).toBe('Sending…');
    await settle();
    expect(sent).toEqual([{ kind: 'problem', message: 'The fog hides the market stalls.', name: 'Ada', email: 'ada@example.com', website: '' }]);
    expect(panel.querySelector('#contact-thanks')?.textContent).toBe(CONTACT_THANKS);
    expect(document.activeElement?.id).toBe('contact-thanks');
  });

  it('refuses a message that is too short, before sending anything, and puts the focus on it', async () => {
    const { panel, sent } = mounted(() => Promise.resolve());
    fill(panel, { message: 'hi' });
    submit(panel);
    await settle();
    expect(sent).toEqual([]);
    expect(status(panel)).toContain('at least 10 characters');
    expect(document.activeElement?.id).toBe('contact-message');
  });

  it('says why a message was not sent, in the server\'s words, and lets the visitor try again', async () => {
    const { panel } = mounted(() => Promise.reject(new DataError('unavailable', '/contact', 'too many messages from here; please try again in a few minutes')));
    fill(panel, { message: 'A message long enough to send.' });
    submit(panel);
    await settle();
    expect(status(panel)).toBe('Not sent: too many messages from here; please try again in a few minutes.');
    expect(panel.querySelector<HTMLButtonElement>('#contact-send')?.disabled).toBe(false);
  });

  it('passes on what a robot typed in the hidden field, for the server to recognise', async () => {
    const { panel, sent } = mounted(() => Promise.resolve());
    fill(panel, { message: 'Buy cheap things at our shop today.', website: 'https://spam.example' });
    submit(panel);
    await settle();
    expect(sent[0]?.website).toBe('https://spam.example');
  });

  it('knows a bad reply address', () => {
    const message = { kind: 'idea', message: 'Long enough to send.', name: '', email: 'nope', website: '' } as const;
    expect(problemOf(message, false)).toContain('does not look right');
    expect(problemOf(message, true)).toBeNull();
    expect(problemOf({ ...message, email: '' }, false)).toBeNull();
  });
});

describe('sending a contact message (D-073)', () => {
  const MESSAGE = { kind: 'idea', message: 'A bakery by the square.', name: '', email: '', website: '' } as const;

  it('posts it as JSON to /api/v1/contact and resolves on 200', async () => {
    const calls: { input: string; init: Parameters<FetchLike>[1] }[] = [];
    const fetch: FetchLike = (input, init) => {
      calls.push({ input, init });
      return Promise.resolve(new Response('{"sent":true}', { status: 200 }));
    };
    await new DataClient({ fetch, now: () => 0 }).contact(MESSAGE);
    expect(calls[0]?.input).toBe('/api/v1/contact');
    expect(calls[0]?.init?.method).toBe('POST');
    expect(calls[0]?.init?.headers).toEqual({ 'content-type': 'application/json' });
    expect(JSON.parse(calls[0]?.init?.body ?? '{}')).toEqual(MESSAGE);
  });

  it('turns a refusal into a DataError with the server\'s words, and no answer into a network failure', async () => {
    const refusing: FetchLike = () => Promise.resolve(new Response('{"error":{"code":"rate_limited","message":"too many messages from here"}}', { status: 429 }));
    await expect(new DataClient({ fetch: refusing, now: () => 0 }).contact(MESSAGE)).rejects.toMatchObject({ failure: 'unavailable', message: 'too many messages from here' });
    const silent: FetchLike = () => Promise.reject(new TypeError('offline'));
    await expect(new DataClient({ fetch: silent, now: () => 0 }).contact(MESSAGE)).rejects.toMatchObject({ failure: 'network' });
    const bare: FetchLike = () => Promise.resolve(new Response('oops', { status: 502 }));
    await expect(new DataClient({ fetch: bare, now: () => 0 }).contact(MESSAGE)).rejects.toThrow('the message could not be sent (502)');
  });
});
