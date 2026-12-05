/**
 * Shared configuration: chains, RPC clients, wallets and demo parameters.
 * Everything secret comes from the repo-root .env; nothing here prints a key.
 */
import { resolve } from "node:path";
import { config } from "dotenv";
import {
  createPublicClient,
  createWalletClient,
  fallback,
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
export type MemberName = "ada" | "bola" | "chidi" | "dayo" | "efe";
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

/** Optional second Lasna RPC (LASNA_RPC_URL_ALT), used automatically when the first one fails. */
const LASNA_ALT_RPC = process.env.LASNA_RPC_URL_ALT;

/** Reactive callback proxies (dev.reactive.network/origins-and-destinations). */
export const CALLBACK_PROXY: Record<DestKey, Address> = {
  base: env("BASE_SEPOLIA_CALLBACK_PROXY") as Address,
  unichain: env("UNICHAIN_SEPOLIA_CALLBACK_PROXY") as Address,
};

/** Home chain of each demo member. */
export const HOME: Record<MemberName, DestKey> = {
  ada: "base", bola: "base", chidi: "unichain", dayo: "unichain", efe: "base",
};

// Demo circle parameters (CLAUDE.md "Demo circle").
export const CONTRIBUTION = 100_000_000n; // 100 mUSDC, 6 decimals
export const GRACE_SECONDS = 20n;

/**
 * Wallet sets. "v1" members ran circles 10 and 1; "clean" members are fresh wallets (CLEAN_* keys in .env)
 * for the recorded circle 3, so nobody starts with a default record.
 */
export type WalletSet = "v1" | "clean";
/** Which AjoReputation contract a vault uses: the original one, or the fresh one deployed for circle 3. */
export type ReputationKey = "v1" | "clean";

export interface CircleConfig {
  id: bigint;
  slots: DestKey[];
  members: MemberName[];
  walletSet: WalletSet;
  reputation: ReputationKey;
  /** Registered on AjoReactive; gate vaults are not (nobody needs to settle them). */
  registered: boolean;
  roundDuration: bigint;
}

const FOUR: MemberName[] = ["ada", "bola", "chidi", "dayo"];

/** Circle ids used on testnet. */
export const CIRCLES = {
  /** Base-only proof circle: Ada and Bola, 2 rounds. */
  proof: { id: 10n, slots: ["base"], members: ["ada", "bola"], walletSet: "v1", reputation: "v1", registered: true,
    roundDuration: 180n },
  /** First 4-member circle across Base and Unichain. */
  main: { id: 1n, slots: ["base", "unichain"], members: FOUR, walletSet: "v1", reputation: "v1", registered: true,
    roundDuration: 180n },
  /** Base vault sharing Base's original AjoReputation, for the first rejection check. */
  reputation: { id: 2n, slots: ["base"], members: FOUR, walletSet: "v1", reputation: "v1", registered: false,
    roundDuration: 180n },
  /** The recorded circle: fresh wallets, fresh reputation contracts, 90 s rounds. */
  clean: { id: 3n, slots: ["base", "unichain"], members: FOUR, walletSet: "clean", reputation: "clean",
    registered: true, roundDuration: 90n },
  /** Base vault sharing circle 3's fresh Base AjoReputation: Dayo is refused, Efe is accepted. */
  cleanGate: { id: 4n, slots: ["base"], members: FOUR, walletSet: "clean", reputation: "clean", registered: false,
    roundDuration: 90n },
} satisfies Record<string, CircleConfig>;
export type CirclePlan = keyof typeof CIRCLES;

let activeSet: WalletSet = "v1";
/** Selects which wallet set `account()` and `wallet()` use for members. The deployer is shared. */
export function useWalletSet(set: WalletSet): void {
  activeSet = set;
}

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
    const urls = key === "lasna" && LASNA_ALT_RPC ? [rpc, LASNA_ALT_RPC] : [rpc];
    const transport = fallback(urls.map((url) => http(url, { timeout: 60_000, retryCount: 5 })));
    publicClients.set(key, createPublicClient({ chain, transport }));
  }
  return publicClients.get(key)!;
}

export function account(who: WalletName): PrivateKeyAccount {
  const prefix = who !== "deployer" && activeSet === "clean" ? "CLEAN_" : "";
  return privateKeyToAccount(env(`${prefix}${who.toUpperCase()}_PRIVATE_KEY`) as Hex);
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
