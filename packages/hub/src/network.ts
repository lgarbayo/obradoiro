import { BlockList, isIPv4 } from "node:net";
import { networkInterfaces } from "node:os";

/** Networks that cannot be reached from the internet. */
const inside = new BlockList();
inside.addSubnet("127.0.0.0", 8);
inside.addSubnet("10.0.0.0", 8);
inside.addSubnet("172.16.0.0", 12);
inside.addSubnet("192.168.0.0", 16);
inside.addSubnet("169.254.0.0", 16);
// Where Tailscale and others put your devices.
inside.addSubnet("100.64.0.0", 10);

export const isPublic = (address: string): boolean => isIPv4(address) && !inside.check(address);

export const isEverywhere = (host: string): boolean => host === "0.0.0.0" || host === "::";

/** The addresses other devices can use for something that listens on `host`. */
export function addressesOf(host: string): string[] {
  if (!isEverywhere(host)) return host === "127.0.0.1" || host === "localhost" ? [] : [host];
  return Object.values(networkInterfaces())
    .flatMap((list) => list ?? [])
    .filter(({ family, internal }) => family === "IPv4" && !internal)
    .map(({ address }) => address);
}
