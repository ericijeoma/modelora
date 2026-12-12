// S3.10: the default test suite cannot reach the network.
import net from 'node:net';
import tls from 'node:tls';

import { startStubServer } from '@modelora/testkit';
import { describe, expect, it } from 'vitest';

describe('the network guard (S3.10)', () => {
  it('throws on a socket to a non-local address, by address and by name', () => {
    // 192.0.2.1 is reserved for documentation; nothing is ever sent, because the guard throws first.
    expect(() => net.connect({ host: '192.0.2.1', port: 9 })).toThrow('network guard');
    expect(() => net.connect(9, '192.0.2.1')).toThrow('network guard');
    expect(() => net.createConnection({ host: 'example.com', port: 80 })).toThrow('network guard: a test tried to open a socket to "example.com"');
    expect(() => tls.connect({ host: 'example.com', port: 443 })).toThrow('network guard');
    expect(() => new net.Socket().connect(443, '2001:db8::1')).toThrow('network guard');
  });

  it('lets a socket to any loopback address through, and to localhost written in any case', () => {
    for (const host of ['127.0.0.2', '::1', 'LocalHost']) {
      const socket = new net.Socket();
      // Nothing listens on port 9: the refusal arrives later as an event, and is not the guard's.
      socket.on('error', () => undefined);
      expect(() => socket.connect(9, host)).not.toThrow();
      socket.destroy();
    }
  });

  it('stops fetch before anything leaves the machine', async () => {
    const failure = await fetch('https://example.com/').then(
      () => null,
      (error: unknown) => error,
    );
    expect(failure).toBeInstanceOf(Error);
    const cause = (failure as Error).cause;
    expect(cause).toBeInstanceOf(Error);
    expect((cause as Error).message).toContain('network guard');
  });

  it('lets a test talk to a server on this machine', async () => {
    const server = await startStubServer(() => ({ body: { hello: 'village' } }));
    try {
      const response = await fetch(`${server.url}/ping`);
      expect(await response.json()).toEqual({ hello: 'village' });
      expect(server.requests).toHaveLength(1);
    } finally {
      await server.close();
    }
  });
});
