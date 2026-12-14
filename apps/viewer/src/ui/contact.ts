/**
 * The contact panel (D-073): a visitor reports a problem or suggests an improvement, and the
 * message is emailed to the maintainer. Nothing is stored, and the page says so. The maintainer's
 * address is never on the page (HG-3: the contact stays anonymous).
 *
 * Every label is a real <label>, the kinds are a fieldset with a legend, and the outcome is
 * announced through an <output>. A field that people never see catches robots that fill in every
 * field (`website`); it is out of sight, out of the tab order, and hidden from screen readers.
 */
import { CONTACT_LIMITS, type ContactKind, type ContactMessage } from '@modelora/contracts/published';

import { DataError } from '../data/client.ts';
import { el } from './dom.ts';

const KINDS: readonly { kind: ContactKind; label: string }[] = [
  { kind: 'problem', label: 'Something is wrong' },
  { kind: 'idea', label: 'An idea or improvement' },
  { kind: 'other', label: 'Something else' },
];

export const CONTACT_THANKS = 'Thank you. Your message is on its way to the maintainer.';

export type ContactPanelOptions = { send: (message: ContactMessage) => Promise<void> };

/** A labelled field: the label above, the control below. */
function field(id: string, label: string, control: HTMLElement): HTMLElement {
  return el('div', { class: 'field' }, [el('label', { text: label, attrs: { for: id } }), control]);
}

/** The message the form holds now. */
function messageOf(form: HTMLFormElement): ContactMessage {
  const value = (name: string): string => {
    const found = form.elements.namedItem(name);
    return found instanceof HTMLInputElement || found instanceof HTMLTextAreaElement ? found.value : '';
  };
  const chosen = KINDS.find(({ kind }) => form.querySelector<HTMLInputElement>(`input[name="kind"][value="${kind}"]`)?.checked === true)?.kind ?? 'other';
  return { kind: chosen, message: value('message').trim(), name: value('name').trim(), email: value('email').trim(), website: value('website') };
}

/** What is wrong with a message before it is sent, in words; null when nothing is. */
export function problemOf(message: ContactMessage, emailValid: boolean): string | null {
  if (message.message.length < CONTACT_LIMITS.messageMin) return `Please write a little more: at least ${String(CONTACT_LIMITS.messageMin)} characters.`;
  if (message.email !== '' && !emailValid) return 'That email address does not look right. Leave it empty if you do not need a reply.';
  return null;
}

export function contactPanel(options: ContactPanelOptions): HTMLElement {
  const status = el('output', { id: 'contact-status', class: 'contact-status' });
  const sendButton = el('button', { id: 'contact-send', text: 'Send', attrs: { type: 'submit' } });
  const textArea = el('textarea', { id: 'contact-message', attrs: { name: 'message', rows: '6', maxlength: String(CONTACT_LIMITS.messageMax), required: '' } });
  const email = el('input', { id: 'contact-email', attrs: { name: 'email', type: 'email', maxlength: String(CONTACT_LIMITS.email), autocomplete: 'email' } });
  const kinds = el('fieldset', { class: 'contact-kinds' }, [
    el('legend', { text: 'What is it about?' }),
    ...KINDS.map(({ kind, label }) => {
      const id = `contact-kind-${kind}`;
      const radio = el('input', { id, attrs: { type: 'radio', name: 'kind', value: kind, ...(kind === 'idea' ? { checked: '' } : {}) } });
      return el('div', { class: 'choice' }, [radio, el('label', { text: label, attrs: { for: id } })]);
    }),
  ]);
  const trap = el('div', { class: 'contact-trap', attrs: { 'aria-hidden': 'true' } }, [
    el('label', { text: 'Leave this empty', attrs: { for: 'contact-website' } }),
    el('input', { id: 'contact-website', attrs: { name: 'website', type: 'text', tabindex: '-1', autocomplete: 'off' } }),
  ]);
  const form = el('form', { class: 'contact', attrs: { novalidate: '' } }, [
    el('p', { text: 'Found something wrong, or have an idea to make the village better? Write it here. Your message is emailed to the person who keeps Modelora; nothing is stored on this site.' }),
    kinds,
    field('contact-message', 'Your message', textArea),
    field('contact-name', 'Your name (optional)', el('input', { id: 'contact-name', attrs: { name: 'name', type: 'text', maxlength: String(CONTACT_LIMITS.name), autocomplete: 'name' } })),
    field('contact-email', 'Your email, if you would like a reply (optional)', email),
    trap,
    sendButton,
    status,
  ]);
  const panel = el('div', { class: 'contact-panel' }, [form]);

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const message = messageOf(form);
    const problem = problemOf(message, email.validity.valid);
    if (problem !== null) {
      status.textContent = problem;
      (message.message.length < CONTACT_LIMITS.messageMin ? textArea : email).focus();
      return;
    }
    sendButton.disabled = true;
    status.textContent = 'Sending…';
    void options.send(message).then(
      () => {
        const thanks = el('p', { id: 'contact-thanks', class: 'contact-thanks', text: CONTACT_THANKS, attrs: { tabindex: '-1' } });
        panel.replaceChildren(thanks);
        thanks.focus();
      },
      (error: unknown) => {
        sendButton.disabled = false;
        status.textContent = error instanceof DataError ? `Not sent: ${error.message}.` : 'Not sent: something went wrong. Please try again later.';
      },
    );
  });
  return panel;
}
