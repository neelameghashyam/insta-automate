// Generate OWNER_PASSWORD_HASH (PBKDF2-SHA256, 100k iterations, same format the Worker verifies).
//   npm run hash-password -- "your password"
// If no argument is given, reads the password from stdin (so it does not end up in shell history).
import { webcrypto as crypto } from "node:crypto";
import { createInterface } from "node:readline";

async function readPassword() {
  if (process.argv[2]) return process.argv[2];
  const rl = createInterface({ input: process.stdin, output: process.stderr });
  return new Promise((resolve) => rl.question("Password: ", (a) => (rl.close(), resolve(a))));
}

const password = await readPassword();
if (!password || password.length < 10) {
  console.error("Use a password of at least 10 characters.");
  process.exit(1);
}
const iterations = 100000;
const salt = crypto.getRandomValues(new Uint8Array(16));
const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
const bits = new Uint8Array(await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations }, key, 256));
const b64 = (u) => Buffer.from(u).toString("base64");
console.log(`pbkdf2$sha256$${iterations}$${b64(salt)}$${b64(bits)}`);
