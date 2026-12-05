import { createPublicClient, fallback, http, type Address, type Hex, type PublicClient } from "viem";
import { baseSepolia, reactiveTestnet, unichainSepolia, type Chain } from "viem/chains";
import { createConfig } from "wagmi";
import { injected } from "wagmi/connectors";

export type ChainKey = "lasna" | "base" | "unichain";
export type DestKey = Exclude<ChainKey, "lasna">;

interface ChainInfo {
  chain: Chain;
  name: string;
  short: string;
  /** Tried in order. PublicNode first: it accepts wider eth_getLogs ranges than the official endpoints. */
  rpcs: string[];
  explorer: string;
  /** Blocks re-scanned on every poll, about 10 s worth: load-balanced RPCs can briefly lag the head. */
  rescan: bigint;
}

export const CHAINS: Record<ChainKey, ChainInfo> = {
  lasna: {
    chain: reactiveTestnet,
    name: "Reactive Lasna",
    short: "Lasna",
    rpcs: ["https://lasna-rpc.rnk.dev/", "https://lasna-omni-rpc.rnk.dev"],
    explorer: "https://lasna.reactscan.net",
    rescan: 5n,
  },
  base: {
    chain: baseSepolia,
    name: "Base Sepolia",
    short: "Base",
    rpcs: ["https://base-sepolia-rpc.publicnode.com", "https://sepolia.base.org"],
    explorer: "https://sepolia.basescan.org",
    rescan: 50n,
  },
  unichain: {
    chain: unichainSepolia,
    name: "Unichain Sepolia",
    short: "Unichain",
    rpcs: ["https://unichain-sepolia-rpc.publicnode.com", "https://sepolia.unichain.org"],
    explorer: "https://sepolia.uniscan.xyz",
    rescan: 15n,
  },
};

export const DEST_KEYS: DestKey[] = ["base", "unichain"];

/** Reactive callback proxies (dev.reactive.network/origins-and-destinations). */
export const CALLBACK_PROXY: Record<DestKey, Address> = {
  base: "0x476F44b11F5C942c58f4c8E3d0300E5710743585",
  unichain: "0x775c9B990ADe401060B78D0e98684eEf8d2466C1",
};

const transport = (key: ChainKey) => fallback(CHAINS[key].rpcs.map((url) => http(url, { timeout: 20_000, retryCount: 1 })));

const clients = Object.fromEntries(
  (Object.keys(CHAINS) as ChainKey[]).map((key) => [
    key,
    createPublicClient({ chain: CHAINS[key].chain, transport: transport(key) }) as PublicClient,
  ]),
) as Record<ChainKey, PublicClient>;

export const client = (key: ChainKey): PublicClient => clients[key];

export function destKeyOf(chainId: number | bigint): DestKey | undefined {
  return DEST_KEYS.find((key) => CHAINS[key].chain.id === Number(chainId));
}

export const txUrl = (key: ChainKey, hash: Hex) => `${CHAINS[key].explorer}/tx/${hash}`;
export const addressUrl = (key: ChainKey, address: Address) => `${CHAINS[key].explorer}/address/${address}`;

/** Wallet side only: reads go through `client()` above. */
export const wagmiConfig = createConfig({
  chains: [baseSepolia, unichainSepolia],
  connectors: [injected()],
  transports: { [baseSepolia.id]: transport("base"), [unichainSepolia.id]: transport("unichain") },
});

declare module "wagmi" {
  interface Register {
    config: typeof wagmiConfig;
  }
}
