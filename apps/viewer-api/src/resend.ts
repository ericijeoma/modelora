/**
 * Sends the contact form's email through Resend (https://resend.com), the service the owner chose
 * (D-073). The key and the maintainer's address come from the environment of the function
 * (`RESEND_API_KEY`, `CONTACT_TO`) and go nowhere but the request to Resend.
 */
import type { OutgoingEmail, Sender, SendOutcome } from './contact.ts';

export const RESEND_URL = 'https://api.resend.com/emails';
/**
 * The sender Resend allows without a verified domain of one's own. It delivers only to the address
 * the Resend account was opened with, so `CONTACT_TO` must be that address until a domain is verified.
 */
export const RESEND_FROM = 'Modelora contact form <onboarding@resend.dev>';
const RESEND_TIMEOUT_MS = 10_000;

export type FetchLike = (input: string, init: { method: string; headers: Record<string, string>; body: string; signal: AbortSignal }) => Promise<Response>;

/** A sender that hands each email to Resend. A refusal or no answer is a failed outcome, never an exception. */
export function resendSender(options: { apiKey: string; to: string; fetch?: FetchLike; timeoutMs?: number }): Sender {
  const fetchOf = options.fetch ?? ((input, init) => fetch(input, init));
  return async (email: OutgoingEmail): Promise<SendOutcome> => {
    const body = JSON.stringify({ from: RESEND_FROM, to: [options.to], subject: email.subject, text: email.text, ...(email.replyTo === null ? {} : { reply_to: email.replyTo }) });
    const [sent] = await Promise.allSettled([
      fetchOf(RESEND_URL, {
        method: 'POST',
        headers: { authorization: `Bearer ${options.apiKey}`, 'content-type': 'application/json' },
        body,
        signal: AbortSignal.timeout(options.timeoutMs ?? RESEND_TIMEOUT_MS),
      }),
    ]);
    if (sent.status === 'rejected') {
      const reason: unknown = sent.reason;
      return { sent: false, reason: reason instanceof Error && reason.name === 'TimeoutError' ? 'resend: no answer in time' : 'resend: unreachable' };
    }
    // Only the status is reported: Resend's answer could repeat the addresses it was given.
    return sent.value.ok ? { sent: true } : { sent: false, reason: `resend: answered ${String(sent.value.status)}` };
  };
}
