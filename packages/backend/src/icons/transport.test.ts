/** Plan 22's address rule, read as numbers since plan 445: no spelling of a private address passes, and public ones do. */
import { describe, expect, it } from "vitest";
import { isPublicAddress } from "./transport";

describe("isPublicAddress", () => {
  it("passes public addresses in any spelling", () => {
    for (const ip of ["93.184.216.34", "8.8.8.8", "2606:2800:220:1:248:1893:25c8:1946", "2606:2800:0220:0001::1", "2a00:1450:4001:80b::200e", "[2606:2800:220:1::1]", "64:ff9b::5db8:d822", "::ffff:93.184.216.34", "2002:5db8:d822::1"]) expect(isPublicAddress(ip), ip).toBe(true);
  });

  it("refuses loopback, private, link-local and reserved addresses however they're written", () => {
    for (const ip of [
      "127.0.0.1", "10.1.2.3", "192.168.0.10", "172.16.5.4", "100.64.0.1", "169.254.1.1", "0.0.0.0", "224.0.0.1", "256.1.1.1",
      "::1", "0:0:0:0:0:0:0:1", "0000:0000:0000:0000:0000:0000:0000:0001", "::", "0:0:0:0:0:0:0:0",
      "::ffff:127.0.0.1", "::ffff:7f00:1", "0:0:0:0:0:ffff:c0a8:1", "::ffff:0:10.0.0.1", "64:ff9b::a00:1", "64:ff9b::127.0.0.1", "2002:c0a8:1::1",
      "::127.0.0.1", "fc00::1", "fd12:3456::1", "fe80::1", "fe80::1%en0", "FE80::1", "fec0::1", "ff02::1", "2001:db8::1", "2001:0:4136:e378::1", "100::1", "64:ff9b:1::1",
      "1:2:3:4:5:6:7:8:9", "1::2::3", "::g", "localhost", "", "example.com", "1.2.3",
    ]) expect(isPublicAddress(ip), ip).toBe(false);
  });
});
