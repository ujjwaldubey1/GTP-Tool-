import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto";

const KEY_LEN = 64;
const SALT_LEN = 16;
const DUMMY_HASH = `scrypt$${"00".repeat(SALT_LEN)}$${"11".repeat(KEY_LEN)}`;

export function hashPassword(password: string): string {
  const salt = randomBytes(SALT_LEN);
  const hash = scryptSync(password, salt, KEY_LEN);
  return `scrypt$${salt.toString("hex")}$${hash.toString("hex")}`;
}

export function verifyPassword(password: string, storedHash: string | null | undefined): boolean {
  const encoded = storedHash?.trim() || DUMMY_HASH;
  const parts = encoded.split("$");
  const saltHex = parts[1] ?? "";
  const hashHex = parts[2] ?? "";
  const salt = Buffer.from(saltHex, "hex");
  const expected = Buffer.from(hashHex, "hex");
  if (parts[0] !== "scrypt" || salt.length !== SALT_LEN || expected.length !== KEY_LEN) {
    scryptSync(password, Buffer.alloc(SALT_LEN), KEY_LEN);
    return false;
  }
  const actual = scryptSync(password, salt, KEY_LEN);
  const match = timingSafeEqual(actual, expected);
  return storedHash ? match : false;
}
