// A local HTTP server for tests of the feeds and model access. It listens on 127.0.0.1 only, so
// tests that use it need no network (S3.10).
import { createServer } from 'node:http';
import type { IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';

export type StubRequest = { method: string; path: string; headers: Record<string, string>; body: string };

export type StubReply = {
  status?: number;
  headers?: Record<string, string>;
  /** Sent as it is when text, as JSON otherwise. */
  body?: unknown;
  /** Wait this long before answering, to provoke a client timeout. */
  delayMs?: number;
};

export type StubServer = {
  /** For example `http://127.0.0.1:53012`. */
  url: string;
  /** Every request received so far, oldest first. */
  requests: StubRequest[];
  close(): Promise<void>;
};

function readBody(request: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    request.on('data', (chunk: Buffer) => chunks.push(chunk));
    request.on('end', () => {
      resolve(Buffer.concat(chunks).toString('utf8'));
    });
    request.on('error', reject);
  });
}

/** Starts a server that answers each request with what `reply` returns for it. */
export async function startStubServer(reply: (request: StubRequest, index: number) => StubReply): Promise<StubServer> {
  const requests: StubRequest[] = [];
  const timers = new Set<NodeJS.Timeout>();
  const server = createServer((incoming, outgoing) => {
    void readBody(incoming).then((body) => {
      const headers = Object.fromEntries(Object.entries(incoming.headers).map(([name, value]) => [name, String(value)]));
      const request: StubRequest = { method: incoming.method ?? '', path: incoming.url ?? '', headers, body };
      requests.push(request);
      const answer = reply(request, requests.length - 1);
      const send = (): void => {
        const text = typeof answer.body === 'string' ? answer.body : JSON.stringify(answer.body ?? {});
        outgoing.writeHead(answer.status ?? 200, { 'content-type': typeof answer.body === 'string' ? 'text/plain' : 'application/json', ...answer.headers });
        outgoing.end(text);
      };
      if (answer.delayMs === undefined) send();
      else {
        const timer = setTimeout(() => {
          timers.delete(timer);
          send();
        }, answer.delayMs);
        timers.add(timer);
      }
    });
  });
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', resolve);
  });
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${String(port)}`,
    requests,
    close: () =>
      new Promise<void>((resolve, reject) => {
        for (const timer of timers) clearTimeout(timer);
        server.closeAllConnections();
        server.close((error) => {
          if (error === undefined) resolve();
          else reject(error);
        });
      }),
  };
}
