import { ristretto255 } from "@noble/curves/ed25519.js";
import { describe, expect, it } from "vitest";
import { calculateGenerator, CPACE_DSI, deriveIsk, generatorString, lvCat, prependLen, scalarFromBytes, scalarMult, scalarMultVfy, transcriptIr } from "./cpace";
import { sha512 } from "@noble/hashes/sha2.js";

// draft-irtf-cfrg-cpace-21, appendices A.1, A.3 and B.3 (ristretto255, SHA-512), copied from the IETF text
const hex = (h: string) => Uint8Array.from(h.replace(/\s+/g, "").match(/../g)!.map((b) => parseInt(b, 16)));
const toHex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
const ascii = (s: string) => new TextEncoder().encode(s);

const PRS = ascii("Password");
const CI = hex("0b415f696e69746961746f720b425f726573706f6e646572");
const SID = hex("7e4b4791d6a8ef019b936c79fb7f2c57");
const YA_SCALAR = hex("da3d23700a9e5699258aef94dc060dfda5ebb61f02a5ea77fad53f4ff0976d08");
const YB_SCALAR = hex("d2316b454718c35362d83d69df6320f38578ed5984651435e2949762d900b80d");
const YA = "d6bac480f2c386c394efc7c47adb9925dcd2630b64f240c50f8d0eec482b9157";
const YB = "3ea7e0b19560d7c0b0f5734f63b955286dfa8232b5ebe63324e2d9e7433f7258";
const K = "80b69a8a76457ab6a4d7f887a4bf6b55a2f80ac19c333f917a05fc9887c8b40f";

describe("plan 320 §4.3: CPace ristretto255-SHA-512 against the draft's vectors", () => {
  it("prepend_len, lv_cat and transcript_ir (A.1, A.3)", () => {
    expect(toHex(prependLen(new Uint8Array()))).toBe("00");
    expect(toHex(prependLen(ascii("1234")))).toBe("0431323334");
    expect(toHex(prependLen(Uint8Array.from({ length: 127 }, (_, i) => i)).subarray(0, 2))).toBe("7f00");
    expect(toHex(prependLen(Uint8Array.from({ length: 128 }, (_, i) => i)).subarray(0, 3))).toBe("800100");
    expect(toHex(lvCat(ascii("1234"), ascii("5"), ascii(""), ascii("678")))).toBe("043132333401350003363738");
    expect(toHex(transcriptIr(ascii("123"), ascii("PartyA"), ascii("234"), ascii("PartyB")))).toBe("03313233065061727479410332333406506172747942");
    expect(toHex(transcriptIr(ascii("3456"), ascii("PartyA"), ascii("2345"), ascii("PartyB")))).toBe("043334353606506172747941043233343506506172747942");
  });

  it("the generator string, its hash and the generator (B.3.1): element derivation, not RFC 9380", () => {
    const gen = generatorString(CPACE_DSI, PRS, CI, SID);
    expect(gen.length).toBe(170);
    expect(toHex(gen)).toBe(
      "11435061636552697374726574746f3235350850617373776f726464" + "00".repeat(100) + "180b415f696e69746961746f720b425f726573706f6e646572107e4b4791d6a8ef019b936c79fb7f2c57",
    );
    expect(toHex(sha512(gen))).toBe("da6d3ddc8802fca9058755ffd3ebde08a9c2c74945901a258482a288b6663af06bf645c93cd1c51512307199c80e84908916d983b34af77205f90851a657ee27");
    expect(toHex(calculateGenerator(PRS, CI, SID).toBytes())).toBe("222b6b195fe84b1652badb6f6a3ae3d24341e7306967f0b8115b40d5698c7e56");
  });

  it("both messages, K both ways and the ISK (B.3.2–B.3.5)", () => {
    const g = calculateGenerator(PRS, CI, SID);
    const ya = scalarFromBytes(YA_SCALAR);
    const yb = scalarFromBytes(YB_SCALAR);
    expect(toHex(scalarMult(ya, g))).toBe(YA);
    expect(toHex(scalarMult(yb, g))).toBe(YB);
    expect(toHex(scalarMultVfy(ya, hex(YB))!)).toBe(K);
    expect(toHex(scalarMultVfy(yb, hex(YA))!)).toBe(K);
    const transcript = transcriptIr(hex(YA), ascii("ADa"), hex(YB), ascii("ADb"));
    expect(toHex(transcript)).toBe("20d6bac480f2c386c394efc7c47adb9925dcd2630b64f240c50f8d0eec482b915703414461203ea7e0b19560d7c0b0f5734f63b955286dfa8232b5ebe63324e2d9e7433f725803414462");
    expect(toHex(deriveIsk(SID, hex(K), transcript))).toBe(
      "b69effbf61b51d56401c0f65601abe428de8206feaaf0e32198896dcae7b35cd2b38950a39dfd5d4a79164614c2984f7daa460b588c1e80c3fa2068af7900447",
    );
  });

  it("scalar_mult_vfy: a valid point (B.3.10), and G.I for one that doesn't decode or is the identity (B.3.11)", () => {
    const s = scalarFromBytes(hex("7cd0e075fa7955ba52c02759a6c90dbbfc10e6d40aea8d283e407d88cf538a05"));
    const x = hex("2c3c6b8c4f3800e7aef6864025b4ed79bd599117e427c41bd47d93d654b4a51c");
    const expected = "7c13645fe790a468f62c39beb7388e541d8405d1ade69d1778c5fe3e7f6b600e";
    expect(toHex(scalarMult(s, ristretto255.Point.fromBytes(x)))).toBe(expected);
    expect(toHex(scalarMultVfy(s, x)!)).toBe(expected);
    expect(scalarMultVfy(s, hex("2b3c6b8c4f3800e7aef6864025b4ed79bd599117e427c41bd47d93d654b4a51c"))).toBeNull();
    expect(scalarMultVfy(s, new Uint8Array(32))).toBeNull();
  });
});
