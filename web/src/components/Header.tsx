import { useEffect, useState } from "react";
import { useAccount, useConnect, useDisconnect } from "wagmi";
import { REGISTERED } from "../lib/circles";
import { short } from "../lib/format";

function ThemeToggle() {
  const [dark, setDark] = useState(() => document.documentElement.classList.contains("dark"));
  useEffect(() => {
    document.documentElement.classList.toggle("dark", dark);
    try {
      localStorage.setItem("ajo-theme", dark ? "dark" : "light");
    } catch {
      // Private mode: the toggle still works for this visit.
    }
  }, [dark]);
  return (
    <button
      type="button"
      onClick={() => setDark(!dark)}
      className="grid size-9 place-items-center rounded-full border border-line text-muted hover:text-ink"
      aria-label={dark ? "Switch to light mode" : "Switch to dark mode"}
    >
      {dark ? (
        <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
          <circle cx="12" cy="12" r="4" />
          <path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
        </svg>
      ) : (
        <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
          <path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z" />
        </svg>
      )}
    </button>
  );
}

export function WalletButton() {
  const { address, isConnected } = useAccount();
  const { connect, connectors, isPending } = useConnect();
  const { disconnect } = useDisconnect();
  if (isConnected && address) {
    return (
      <button type="button" onClick={() => disconnect()} className="rounded-full border border-line px-3 py-1.5 font-mono text-xs hover:border-accent" title="Disconnect">
        {short(address)}
      </button>
    );
  }
  const connector = connectors[0];
  return (
    <button
      type="button"
      disabled={!connector || isPending}
      onClick={() => connector && connect({ connector })}
      className="rounded-full bg-accent px-3.5 py-1.5 text-sm font-medium text-surface hover:opacity-90 disabled:opacity-50"
    >
      {isPending ? "Connecting…" : "Connect wallet"}
    </button>
  );
}

export function Header({ circleId, onCircle }: { circleId: number; onCircle: (id: number) => void }) {
  return (
    <header className="sticky top-0 z-20 border-b border-line bg-bg/85 backdrop-blur">
      <div className="mx-auto flex max-w-6xl items-center gap-3 px-4 py-3 sm:px-6">
        <a href="#top" className="flex items-center gap-2 font-display text-lg font-semibold tracking-tight">
          <img src="/favicon.svg" alt="" className="size-6" />
          AjoChain
        </a>
        <nav className="ml-4 hidden gap-5 text-sm text-muted md:flex">
          <a href="#members" className="hover:text-ink">Members</a>
          <a href="#loop" className="hover:text-ink">Live loop</a>
          <a href="#actions" className="hover:text-ink">Take part</a>
          <a href="#verify" className="hover:text-ink">Verify</a>
        </nav>
        <div className="ml-auto flex items-center gap-2">
          {REGISTERED.length > 1 && (
            <label className="flex items-center gap-1.5 text-sm">
              <span className="sr-only">Circle</span>
              <select
                value={circleId}
                onChange={(e) => onCircle(Number(e.target.value))}
                className="max-w-40 rounded-full border border-line bg-surface px-2.5 py-1.5 text-xs"
              >
                {REGISTERED.map((c, i) => (
                  <option key={c.id} value={c.id}>
                    Circle {c.id} · {i === 0 ? "latest" : `${c.size} members`}
                  </option>
                ))}
              </select>
            </label>
          )}
          <ThemeToggle />
          <WalletButton />
        </div>
      </div>
    </header>
  );
}
