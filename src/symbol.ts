// SipHash-1-3 with a zero key. BigInt keeps the 64-bit rotations exact.
const mask = (1n << 64n) - 1n;
const rot = (x: bigint, n: bigint) => ((x << n) | (x >> (64n - n))) & mask;
export function hash(x: string): bigint {
  let a = 0x736f6d6570736575n,
    b = 0x646f72616e646f6dn;
  let c = 0x6c7967656e657261n,
    d = 0x7465646279746573n;
  function mix() {
    a = (a + b) & mask;
    b = rot(b, 13n) ^ a;
    a = rot(a, 32n);
    c = (c + d) & mask;
    d = rot(d, 16n) ^ c;
    a = (a + d) & mask;
    d = rot(d, 21n) ^ a;
    c = (c + b) & mask;
    b = rot(b, 17n) ^ c;
    c = rot(c, 32n);
  }
  const bytes = new TextEncoder().encode(x);
  for (let i = 0; i <= bytes.length; i += 8) {
    let m = i + 8 > bytes.length ? BigInt(bytes.length & 255) << 56n : 0n;
    for (let j = 0; j < 8 && i + j < bytes.length; j++)
      m |= BigInt(bytes[i + j]) << BigInt(8 * j);
    d ^= m;
    mix();
    a ^= m;
  }
  c ^= 255n;
  mix();
  mix();
  mix();
  return a ^ b ^ c ^ d;
}
export function level(x: string) {
  let h = hash(x),
    result = 0;
  for (let i = 0; i < 4; i++, h >>= 16n) {
    const v = Number(h & 65535n);
    result += (v ? 31 - Math.clz32(v & -v) : 16) << (6 * i);
  }
  return result;
}
export const boundary = (s: string, k: number) => level(s) >= k * 262144;
