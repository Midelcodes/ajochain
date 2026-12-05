import { useState } from "react";
import type { SourceStatus } from "../hooks/useLogs";
import { CHAINS, txUrl, type ChainKey } from "../lib/chains";
import type { FeedItem, Tone } from "../lib/feed";
import { ago, timeOfDay } from "../lib/format";
import { Card, ChainBadge, Section, chainDot, useNow } from "./ui";

const PAGE = 30;

const TONE: Record<Tone, string> = {
  neutral: "",
  good: "text-ok",
  warn: "text-bad",
  pay: "text-ochre",
};

function SyncStatus({ chains, status }: { chains: ChainKey[]; status: Record<string, SourceStatus> }) {
  return (
    <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
      {chains.map((chain) => {
        const entries = Object.entries(status).filter(([id]) => id.startsWith(`${chain}:`)).map(([, s]) => s);
        const error = entries.find((s) => s.error)?.error;
        const synced = entries.length > 0 && entries.every((s) => s.synced);
        return (
          <span key={chain} className="inline-flex items-center gap-1.5" title={error}>
            <span className={`size-1.5 rounded-full ${error ? "bg-bad" : synced ? chainDot(chain) : "animate-pulse bg-muted"}`} aria-hidden />
            {CHAINS[chain].short}: {error ? "RPC error, retrying" : synced ? "live" : "loading history"}
          </span>
        );
      })}
      <span>polled every 4 s</span>
    </div>
  );
}

export function Feed({ items, status, chains }: { items: FeedItem[]; status: Record<string, SourceStatus>; chains: ChainKey[] }) {
  const now = useNow(5000);
  const [shown, setShown] = useState(PAGE);
  const loading = Object.keys(status).length === 0 || Object.values(status).some((s) => !s.synced && !s.error);
  return (
    <Section
      id="loop"
      eyebrow="Live loop"
      title="Every decision, on-chain"
      intro="A payment on Base or Unichain wakes the collector on Lasna. It counts the payment, and when the round is complete it calls back into both vaults to pay the pot. Read straight from the three chains."
    >
      <div className="mb-4">
        <SyncStatus chains={chains} status={status} />
      </div>
      <Card className="overflow-hidden">
        {items.length === 0 ? (
          <p className="p-6 text-sm text-muted">{loading ? "Reading events from the three chains…" : "No events yet for this circle."}</p>
        ) : (
          <ol className="divide-y divide-line">
            {items.slice(0, shown).map((item) => (
              <li key={item.key} className="grid grid-cols-[auto_1fr] gap-x-3 px-4 py-3.5 sm:px-5">
                <span className={`mt-1.5 size-2.5 rounded-full ${chainDot(item.chain)}`} aria-hidden />
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <span className={`font-medium ${TONE[item.tone]}`}>{item.title}</span>
                    <ChainBadge chain={item.chain} />
                    {item.latency && (
                      <span className="rounded-full bg-ok-soft px-2 py-0.5 text-xs font-medium text-ok">{item.latency}</span>
                    )}
                  </div>
                  <p className="mt-0.5 text-sm text-muted">{item.detail}</p>
                  <p className="mt-1 flex flex-wrap gap-x-3 text-xs text-muted">
                    <time dateTime={new Date(item.time * 1000).toISOString()} title={timeOfDay(item.time)}>{ago(item.time, now)}</time>
                    <a href={txUrl(item.chain, item.txHash)} target="_blank" rel="noreferrer" className="font-mono hover:text-accent">
                      tx {item.txHash.slice(0, 10)}… ↗
                    </a>
                  </p>
                </div>
              </li>
            ))}
          </ol>
        )}
        {items.length > shown && (
          <button type="button" onClick={() => setShown(shown + PAGE)} className="w-full border-t border-line py-3 text-sm font-medium text-accent hover:bg-sunken">
            Show older events ({items.length - shown} more)
          </button>
        )}
      </Card>
      <p className="mt-3 text-xs text-muted">
        Latency comes from block timestamps, which have 1 s resolution and can differ by about a second between chains.
      </p>
    </Section>
  );
}
