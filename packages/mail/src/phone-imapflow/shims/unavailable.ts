// Plan 387: node:net, node:tls, node:dns and socks on the phone. imapflow reaches them only without a `transport` (its own
// sockets) or with a proxy; the phone always passes the native transport and never a proxy, so a call here is a bug.
const unavailable = (name: string) => () => {
  throw Object.assign(new Error(`${name} isn't available on the phone: IMAP runs over the native mail socket`), { code: "EUNAVAILABLE" });
};

export const connect = unavailable("net.connect");
export const createConnection = connect;
export const lookup = unavailable("dns.lookup");
export const isIP = (host: string): 0 | 4 | 6 => (/^\d{1,3}(\.\d{1,3}){3}$/.test(host) ? 4 : host.includes(":") ? 6 : 0);
export class SocksClient {
  static createConnection = unavailable("socks");
}
export default { connect, createConnection, lookup, isIP };
