/**
 * Shared configuration: chains, RPC clients, wallets and demo parameters.
 * Everything secret comes from the repo-root .env; nothing here prints a key.
 */
import { resolve } from "node:path";
import { config } from "dotenv";
import {
  createPublicClient,
  createWalletClient,
  http,
  parseAbi,
  type Address,
  type Chain,
  type Hex,
  type PublicClient,
  type WalletClient,
} from "viem";
import { privateKeyToAccount, type PrivateKeyAccount } from "viem/accounts";
import { baseSepolia, reactiveTestnet, unichainSepolia } from "viem/chains";

export const ROOT = resolve(import.meta.dirname, "../../..");
config({ path: resolve(ROOT, ".env"), quiet: true });

export type ChainKey = "lasna" | "base" | "unichain";
export type DestKey = Exclude<ChainKey, "lasna">;
export type MemberName = "ada" | "bola" | "chidi" | "dayo";
export type WalletName = "deployer" | MemberName;

function env(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing ${name} in .env`);
  return value;
}

export const CHAINS: Record<ChainKey, { chain: Chain; rpc: string }> = {
  lasna: { chain: reactiveTestnet, rpc: env("LASNA_RPC_URL") },
  base: { chain: baseSepolia, rpc: env("BASE_SEPOLIA_RPC_URL") },
  unichain: { chain: unichainSepolia, rpc: env("UNICHAIN_SEPOLIA_RPC_URL") },
};

/** Reactive callback proxies (dev.reactive.network/origins-and-destinations). */
export const CALLBACK_PROXY: Record<DestKey, Address> = {
  base: env("BASE_SEPOLIA_CALLBACK_PROXY") as Address,
  unichain: env("UNICHAIN_SEPOLIA_CALLBACK_PROXY") as Address,
};

/** Home chain of each demo member. */
export const HOME: Record<MemberName, DestKey> = { ada: "base", bola: "base", chidi: "unichain", dayo: "unichain" };

// Demo circle parameters (CLAUDE.md "Demo circle").
export const CONTRIBUTION = 100_000_000n; // 100 mUSDC, 6 decimals
export const ROUND_DURATION = 180n;
export const GRACE_SECONDS = 20n;

/** Circle ids used on testnet. */
export const CIRCLES = {
  /** Base-only proof circle: Ada and Bola, 2 rounds. */
  proof: { id: 10n, slots: ["base"] as DestKey[], members: ["ada", "bola"] as MemberName[] },
  /** The demo circle: 4 members across Base and Unichain, 4 rounds. */
  main: { id: 1n, slots: ["base", "unichain"] as DestKey[], members: ["ada", "bola", "chidi", "dayo"] as MemberName[] },
  /** Second Base vault sharing Base's AjoReputation, for the rejection demo. Not registered on Lasna. */
  reputation: { id: 2n, slots: ["base"] as DestKey[], members: ["ada", "bola", "chidi", "dayo"] as MemberName[] },
} as const;
export type CirclePlan = keyof typeof CIRCLES;

/** Collateral = (totalRounds - 1) x contribution, with one round per member. */
export function collateralFor(totalMembers: number): bigint {
  return BigInt(totalMembers - 1) * CONTRIBUTION;
}

export const SYSTEM_CONTRACT: Address = "0x8888888888888888888888888888888888888888";
export const DEBT_ABI = parseAbi(["function debt(address) view returns (uint256)"]);

const publicClients = new Map<ChainKey, PublicClient>();
export function pub(key: ChainKey): PublicClient {
  if (!publicClients.has(key)) {
    const { chain, rpc } = CHAINS[key];
    publicClients.set(key, createPublicClient({ chain, transport: http(rpc, { timeout: 60_000, retryCount: 5 }) }));
  }
  return publicClients.get(key)!;
}

export function account(who: WalletName): PrivateKeyAccount {
  return privateKeyToAccount(env(`${who.toUpperCase()}_PRIVATE_KEY`) as Hex);
}

export function wallet(key: ChainKey, who: WalletName): WalletClient & { account: PrivateKeyAccount } {
  const { chain, rpc } = CHAINS[key];
  return createWalletClient({
    account: account(who),
    chain,
    transport: http(rpc, { timeout: 60_000, retryCount: 5 }),
  }) as WalletClient & { account: PrivateKeyAccount };
}

export function txUrl(key: ChainKey, hash: Hex): string {
  return `${CHAINS[key].chain.blockExplorers!.default.url}/tx/${hash}`;
}

export function addressUrl(key: ChainKey, address: Address): string {
  return `${CHAINS[key].chain.blockExplorers!.default.url}/address/${address}`;
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
