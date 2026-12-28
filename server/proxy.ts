import { BlockList, isIPv6 } from 'node:net';

const privateNets = new BlockList();
privateNets.addSubnet('127.0.0.0', 8);
privateNets.addSubnet('10.0.0.0', 8);
privateNets.addSubnet('172.16.0.0', 12);
privateNets.addSubnet('192.168.0.0', 16);
privateNets.addAddress('::1', 'ipv6');
privateNets.addSubnet('fc00::', 7, 'ipv6');

/**
 * Trusts one hop: the reverse proxy that connects to us from this machine or a private network.
 * Fastify ignores a plain hop count (trustProxy: 1), because it cannot tell who the peer is.
 */
export function trustOneProxy(address: string, hop: number): boolean {
  return hop === 0 && privateNets.check(address, isIPv6(address) ? 'ipv6' : 'ipv4');
}
