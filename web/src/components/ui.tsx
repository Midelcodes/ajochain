import { useEffect, useState, type ReactNode } from "react";
import { CHAINS, type ChainKey } from "../lib/chains";

const CHAIN_STYLE: Record<ChainKey, string> = {
  base: "text-base border-base/40 bg-base/10",
  unichain: "text-unichain border-unichain/40 bg-unichain/10",
  lasna: "text-lasna border-lasna/40 bg-lasna/10",
};
const CHAIN_DOT: Record<ChainKey, string> = { base: "bg-base", unichain: "bg-unichain", lasna: "bg-lasna" };

export function ChainBadge({ chain, long = false }: { chain: ChainKey; long?: boolean }) {
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-xs font-medium whitespace-nowrap ${CHAIN_STYLE[chain]}`}>
      <span className={`size-1.5 rounded-full ${CHAIN_DOT[chain]}`} aria-hidden />
      {long ? CHAINS[chain].name : CHAINS[chain].short}
    </span>
  );
}

export const chainDot = (chain: ChainKey) => CHAIN_DOT[chain];

export function Section({ id, eyebrow, title, intro, children }: {
  id: string;
  eyebrow: string;
  title: string;
  intro?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section id={id} className="scroll-mt-20 py-10 sm:py-14">
      <p className="text-xs font-semibold tracking-[0.14em] text-ochre uppercase">{eyebrow}</p>
      <h2 className="mt-2 font-display text-2xl font-semibold tracking-tight sm:text-3xl">{title}</h2>
      {intro && <p className="mt-2 max-w-2xl text-muted">{intro}</p>}
      <div className="mt-6">{children}</div>
    </section>
  );
}

export function Card({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <div className={`rounded-2xl border border-line bg-surface ${className}`}>{children}</div>;
}

export function ExtLink({ href, children, className = "" }: { href: string; children: ReactNode; className?: string }) {
  return (
    <a href={href} target="_blank" rel="noreferrer" className={`underline decoration-line underline-offset-4 hover:decoration-accent ${className}`}>
      {children}
    </a>
  );
}

export function Skeleton({ className = "" }: { className?: string }) {
  return <span className={`inline-block animate-pulse rounded bg-sunken ${className}`} aria-hidden />;
}

/** Current unix time in seconds, updated every `ms`. */
export function useNow(ms = 1000): number {
  const [now, setNow] = useState(() => Date.now() / 1000);
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now() / 1000), ms);
    return () => clearInterval(t);
  }, [ms]);
  return now;
}
