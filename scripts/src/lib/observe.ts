/**
 * Read-side helpers for the demo runner: block timestamps and event lookups that cope with public RPC limits
 * (Base Sepolia caps eth_getLogs at 200 blocks; load-balanced nodes can lag a block behind a receipt).
 */
import type { Address } from "viem";
import { pub, sleep, type ChainKey } from "./config.js";
import { abi } from "./contracts.js";
import type { TxRef } from "./report.js";

export type Args = Record<string, unknown>;

const RETRIES = 10;
const RETRY_MS = 3_000;
/** Max blocks per eth_getLogs request, per chain. */
const LOG_CHUNK: Record<ChainKey, bigint> = { lasna: 1_000n, base: 190n, unichain: 190n };

/** Block timestamp in seconds, retried while a lagging node has not seen the block yet. */
export async function blockTime(chain: ChainKey, blockNumber: bigint): Promise<number> {
  for (let attempt = 1; ; attempt++) {
    try {
      return Number((await pub(chain).getBlock({ blockNumber })).timestamp);
    } catch (err) {
      if (attempt >= RETRIES) throw err;
      await sleep(RETRY_MS);
    }
  }
}

/**
 * The most recent `eventName` log matching `args` at or after `fromBlock`, as a TxRef.
 * Scans backwards in chunks from the latest block, retrying a few times if nothing is found yet.
 */
export async function findEvent(chain: ChainKey, address: Address, eventName: string, args: Args, fromBlock: bigint,
  note?: (a: Args) => string): Promise<TxRef | undefined> {
  const contractAbi = chain === "lasna" ? abi.reactive : abi.circle;
  for (let attempt = 1; attempt <= RETRIES; attempt++) {
    if (attempt > 1) await sleep(RETRY_MS);
    const latest = await pub(chain).getBlockNumber();
    for (let to = latest; to >= fromBlock; to -= LOG_CHUNK[chain]) {
      const from = to - LOG_CHUNK[chain] + 1n > fromBlock ? to - LOG_CHUNK[chain] + 1n : fromBlock;
      const logs = await pub(chain).getContractEvents({ address, abi: contractAbi, eventName, args, fromBlock: from, toBlock: to });
      const log = logs.at(-1);
      if (log) {
        const time = await blockTime(chain, log.blockNumber!);
        return { chain, hash: log.transactionHash!, time, note: note?.((log as unknown as { args: Args }).args) };
      }
    }
  }
  return undefined;
}

/** Block number of a transaction, retried like `blockTime`. */
export async function blockOf(chain: ChainKey, hash: `0x${string}`): Promise<bigint> {
  return (await pub(chain).waitForTransactionReceipt({ hash })).blockNumber;
}
