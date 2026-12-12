// The default test suite uses no network (MODELORA.md 11.2, S3.10). This guard makes that a fact:
// opening a socket to anything but this machine throws, before any name is looked up.
import net from 'node:net';

/**
 * The loopback addresses, which never leave this machine: 127.0.0.0/8 and ::1. A `BlockList` also
 * matches an IPv4 address written as IPv6 (`::ffff:127.0.0.1`, `::ffff:7f00:1`) against the IPv4 range.
 */
const LOOPBACK = new net.BlockList();
LOOPBACK.addSubnet('127.0.0.0', 8, 'ipv4');
LOOPBACK.addAddress('::1', 'ipv6');

/** True when a host names this machine: `localhost`, or a loopback address in any of its spellings. */
function isLoopback(host: string): boolean {
  if (host.toLowerCase() === 'localhost') return true;
  const version = net.isIP(host);
  if (version === 0) return false;
  return LOOPBACK.check(host, version === 4 ? 'ipv4' : 'ipv6');
}

type ConnectArguments = Parameters<typeof net.Socket.prototype.connect>;

/** The host a `connect` call is for. Null for a local pipe, which has no host. */
function hostOf(args: readonly unknown[]): string | null {
  // `net.connect` passes its normalised arguments on as one array: [options, callback].
  const first: unknown = Array.isArray(args[0]) ? (args[0] as unknown[])[0] : args[0];
  if (typeof first === 'object' && first !== null) {
    const options = first as { host?: unknown; path?: unknown };
    if (typeof options.path === 'string') return null;
    return typeof options.host === 'string' ? options.host : 'localhost';
  }
  if (typeof first === 'string') return null;
  return typeof args[1] === 'string' ? args[1] : 'localhost';
}

const originalConnect = net.Socket.prototype.connect;

net.Socket.prototype.connect = function guardedConnect(this: net.Socket, ...args: ConnectArguments): net.Socket {
  const host = hostOf(args);
  if (host !== null && !isLoopback(host)) {
    throw new Error(`network guard: a test tried to open a socket to "${host}". The default suite must not use the network; live checks run with pnpm test:live:*.`);
  }
  return originalConnect.apply(this, args);
} as typeof net.Socket.prototype.connect;
