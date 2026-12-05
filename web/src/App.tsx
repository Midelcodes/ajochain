import { useMemo, useState } from "react";
import { circleAbi, reactiveAbi } from "./abis";
import { Actions } from "./components/Actions";
import { Feed } from "./components/Feed";
import { Header } from "./components/Header";
import { Hero } from "./components/Hero";
import { Members } from "./components/Members";
import { ExtLink } from "./components/ui";
import { Verify } from "./components/Verify";
import { generated } from "./config";
import { useCircle } from "./hooks/useCircle";
import { useLogs, type LogSource } from "./hooks/useLogs";
import type { ChainKey } from "./lib/chains";
import { REACTIVE, circleById, initialCircleId } from "./lib/circles";
import { buildFeed } from "./lib/feed";

export function App() {
  const [circleId, setCircleId] = useState(initialCircleId);
  const cfg = circleById(circleId);
  const { data: c, error } = useCircle(cfg);

  const sources = useMemo<LogSource[]>(
    () => [
      { chain: "lasna", address: REACTIVE.address, abi: reactiveAbi, startBlock: REACTIVE.startBlock },
      ...cfg.vaults.map((v) => ({ chain: v.chain, address: v.address, abi: circleAbi, startBlock: v.startBlock })),
    ],
    [cfg],
  );
  const { events, status } = useLogs(sources);
  const items = useMemo(
    () => (c ? buildFeed(events, cfg.id, { roundDuration: c.roundDuration, grace: c.grace, totalMembers: c.totalMembers }) : []),
    [events, cfg.id, c?.roundDuration, c?.grace, c?.totalMembers],
  );
  const chains: ChainKey[] = ["lasna", ...cfg.vaults.map((v) => v.chain)];

  function selectCircle(id: number) {
    setCircleId(id);
    const url = new URL(window.location.href);
    url.searchParams.set("circle", String(id));
    window.history.replaceState(null, "", url);
  }

  return (
    <>
      <Header circleId={circleId} onCircle={selectCircle} />
      <main className="mx-auto max-w-6xl px-4 sm:px-6">
        {error && !c && (
          <p className="mt-6 rounded-xl border border-bad/30 bg-bad-soft px-4 py-3 text-sm text-bad">
            Could not read the circle from Lasna yet ({(error as Error).message.split("\n")[0]}). Retrying every 4 s.
          </p>
        )}
        <Hero c={c} />
        <Members c={c} />
        <Feed items={items} status={status} chains={chains} />
        <Actions key={cfg.id} cfg={cfg} c={c} />
        <Verify />
      </main>
      <footer className="border-t border-line">
        <div className="mx-auto flex max-w-6xl flex-wrap justify-between gap-2 px-4 py-6 text-sm text-muted sm:px-6">
          <span>AjoChain · Reactive Omni Buildathon · testnets only</span>
          <ExtLink href={generated.repo}>Source on GitHub</ExtLink>
        </div>
      </footer>
    </>
  );
}
