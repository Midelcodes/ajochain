/**
 * Creates the deployer and demo-member wallets in the repo-root .env.
 *
 * - Copies .env.example to .env if .env does not exist yet.
 * - Generates a key only where <NAME>_PRIVATE_KEY is empty; existing keys are never replaced.
 * - Writes <NAME>_ADDRESS next to each key.
 * - Prints addresses only. Private keys never leave the .env file.
 */
import { copyFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";

const ROOT = resolve(import.meta.dirname, "../..");
const ENV_PATH = resolve(ROOT, ".env");
const EXAMPLE_PATH = resolve(ROOT, ".env.example");

const WALLETS = [
  { name: "DEPLOYER", role: "deployer (all chains)" },
  { name: "ADA", role: "member, home Base Sepolia" },
  { name: "BOLA", role: "member, home Base Sepolia" },
  { name: "CHIDI", role: "member, home Unichain Sepolia" },
  { name: "DAYO", role: "member, home Unichain Sepolia" },
  // Fresh set for the recorded circle 3: nobody carries a default record from earlier runs.
  { name: "CLEAN_ADA", role: "circle 3 member, home Base Sepolia" },
  { name: "CLEAN_BOLA", role: "circle 3 member, home Base Sepolia" },
  { name: "CLEAN_CHIDI", role: "circle 3 member, home Unichain Sepolia" },
  { name: "CLEAN_DAYO", role: "circle 3 member, home Unichain Sepolia (also joins on Base)" },
  { name: "CLEAN_EFE", role: "newcomer with no defaults, home Base Sepolia" },
] as const;

/** Sets KEY=value in the env text, replacing an existing line or appending a new one. */
function setVar(text: string, key: string, value: string): string {
  const line = new RegExp(`^${key}=.*$`, "m");
  return line.test(text) ? text.replace(line, `${key}=${value}`) : `${text.trimEnd()}\n${key}=${value}\n`;
}

function getVar(text: string, key: string): string {
  return text.match(new RegExp(`^${key}=(.*)$`, "m"))?.[1]?.trim() ?? "";
}

if (!existsSync(ENV_PATH)) copyFileSync(EXAMPLE_PATH, ENV_PATH);
let env = readFileSync(ENV_PATH, "utf8");

for (const { name, role } of WALLETS) {
  let key = getVar(env, `${name}_PRIVATE_KEY`) as `0x${string}`;
  const created = !key;
  if (created) {
    key = generatePrivateKey();
    env = setVar(env, `${name}_PRIVATE_KEY`, key);
  }
  const address = privateKeyToAccount(key).address;
  env = setVar(env, `${name}_ADDRESS`, address);
  console.log(`${name.padEnd(8)} ${address}  ${role}${created ? "  (new)" : ""}`);
}

writeFileSync(ENV_PATH, env);
console.log(`\nKeys stored in ${ENV_PATH} (gitignored).`);
