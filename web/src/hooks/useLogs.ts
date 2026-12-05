import { useEffect, useState } from "react";
import { parseEventLogs, type Abi, type Address, type Hex, type Log } from "viem";
import { CHAINS, client, type ChainKey } from "../lib/chains";
import { POLL_MS } from "./useCircle";

/** Public RPCs reject wide eth_getLogs ranges (Base Sepolia makes 5 blocks a second). */
const CHUNK = 2_000n;

export interface LogSource {
  chain: ChainKey;
  address: Address;
  abi: Abi;
  /** The contract's deployment block: nothing older can concern it. */
  startBlock: number;
}

export interface ChainEvent {
  key: string;
  chain: ChainKey;
  address: Address;
  eventName: string;
  args: Record<string, unknown>;
  txHash: Hex;
  blockNumber: bigint;
  logIndex: number;
  /** Block timestamp, seconds. */
  time: number;
}

export interface SourceStatus {
  /** Every block from the deployment block to the head has been scanned once. */
  synced: boolean;
  error?: string;
}

const sourceId = (s: LogSource) => `${s.chain}:${s.address.toLowerCase()}`;

/**
 * Polls eth_getLogs for every source: history first, from the deployment block in CHUNK-sized ranges, then
 * only new blocks every POLL_MS. Results accumulate, deduplicated by (chain, tx, logIndex).
 */
export function useLogs(sources: LogSource[]) {
  const [events, setEvents] = useState<ChainEvent[]>([]);
  const [status, setStatus] = useState<Record<string, SourceStatus>>({});
  const depKey = sources.map(sourceId).join("|");

  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const cursor = new Map(sources.map((s) => [sourceId(s), BigInt(s.startBlock)]));
    const seen = new Set<string>();
    const blockTimes = new Map<string, Promise<number>>();
    setEvents([]);
    setStatus({});

    const timeOf = (chain: ChainKey, log: Log): Promise<number> => {
      const stamped = (log as Log & { blockTimestamp?: bigint | Hex }).blockTimestamp;
      // Lasna fills blockTimestamp with 0x0, so a zero stamp means "not provided".
      if (stamped !== undefined && stamped !== null && Number(stamped) > 0) return Promise.resolve(Number(stamped));
      const id = `${chain}:${log.blockNumber}`;
      if (!blockTimes.has(id)) {
        const p = client(chain).getBlock({ blockNumber: log.blockNumber! }).then((b) => Number(b.timestamp));
        p.catch(() => blockTimes.delete(id));
        blockTimes.set(id, p);
      }
      return blockTimes.get(id)!;
    };

    const record = (id: string, patch: Partial<SourceStatus>) => {
      if (!stopped) setStatus((prev) => ({ ...prev, [id]: { ...(prev[id] ?? { synced: false }), ...patch } }));
    };

    async function pull(s: LogSource) {
      const id = sourceId(s);
      const rpc = client(s.chain);
      const head = await rpc.getBlockNumber();
      let from = cursor.get(id)!;
      while (from <= head && !stopped) {
        const to = from + CHUNK - 1n < head ? from + CHUNK - 1n : head;
        const logs = await rpc.getLogs({ address: s.address, fromBlock: from, toBlock: to });
        const decoded = parseEventLogs({ abi: s.abi, logs, strict: false }).filter((l) => {
          const key = `${s.chain}:${l.transactionHash}:${l.logIndex}`;
          return !seen.has(key);
        });
        const fresh = await Promise.all(
          decoded.map(async (l): Promise<ChainEvent> => ({
            key: `${s.chain}:${l.transactionHash}:${l.logIndex}`,
            chain: s.chain,
            address: s.address,
            eventName: l.eventName as string,
            args: (l.args ?? {}) as Record<string, unknown>,
            txHash: l.transactionHash!,
            blockNumber: l.blockNumber!,
            logIndex: l.logIndex!,
            time: await timeOf(s.chain, l),
          })),
        );
        if (stopped) return;
        fresh.forEach((e) => seen.add(e.key));
        if (fresh.length) setEvents((prev) => [...prev, ...fresh]);
        from = to + 1n;
        // Re-scan a short tail next time: a lagging RPC node may not have served the newest blocks yet.
        const floor = BigInt(s.startBlock);
        const next = from - CHAINS[s.chain].rescan;
        cursor.set(id, next > floor && from > head ? next : from);
      }
      record(id, { synced: true, error: undefined });
    }

    async function tick() {
      await Promise.all(
        sources.map((s) =>
          pull(s).catch((err: Error) => record(sourceId(s), { error: err.message.split("\n")[0] })),
        ),
      );
      if (!stopped) timer = setTimeout(tick, POLL_MS);
    }
    tick();

    return () => {
      stopped = true;
      clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [depKey]);

  return { events, status };
}
