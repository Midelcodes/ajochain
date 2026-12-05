import type { ReactNode } from "react";
import type { CircleState } from "../hooks/useCircle";
import { CHAINS } from "../lib/chains";
import { clock, nameOf, timeOfDay, usdc } from "../lib/format";
import { Skeleton, useNow } from "./ui";

function Stat({ label, value, sub }: { label: string; value: ReactNode; sub: ReactNode }) {
  return (
    <div className="rounded-2xl border border-line bg-surface p-4">
      <p className="text-xs font-medium tracking-wide text-muted uppercase">{label}</p>
      <p className="tnum mt-1.5 font-display text-2xl font-semibold sm:text-[1.7rem]">{value}</p>
      <p className="mt-1 text-sm text-muted">{sub}</p>
    </div>
  );
}

/** The circle as seats around a ring: who has received, who receives now, who has paid this round. */
function Ring({ c }: { c: CircleState }) {
  const size = 260;
  const r = 96;
  const seats = Array.from({ length: c.totalMembers }, (_, i) => c.members[i]);
  const pot = c.vaults.reduce((sum, v) => sum + v.pot, 0n);
  return (
    <svg viewBox={`0 0 ${size} ${size}`} className="mx-auto w-full max-w-[280px]" role="img"
      aria-label={`Circle of ${c.totalMembers} seats`}>
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--line)" strokeWidth="2" strokeDasharray="4 6" />
      {seats.map((m, i) => {
        const angle = (i / seats.length) * 2 * Math.PI - Math.PI / 2;
        const x = size / 2 + r * Math.cos(angle);
        const y = size / 2 + r * Math.sin(angle);
        const receiving = c.phase === "Active" && i === c.round;
        const received = m && (i < c.round || c.phase === "Completed");
        const fill = !m ? "var(--surface)" : received ? "var(--ok-soft)" : m.paid ? "var(--accent-soft)" : "var(--surface)";
        const stroke = receiving ? "var(--ochre)" : !m ? "var(--line)" : received ? "var(--ok)" : "var(--accent)";
        return (
          <g key={i}>
            {receiving && <circle cx={x} cy={y} r="30" fill="var(--ochre-soft)" />}
            <circle cx={x} cy={y} r="22" fill={fill} stroke={stroke} strokeWidth={receiving ? 3 : 2}
              strokeDasharray={m ? undefined : "3 4"} />
            <text x={x} y={y + 4} textAnchor="middle" fontSize="12" fontWeight="600" fill="var(--ink)">
              {m ? nameOf(m.address).slice(0, 5) : "open"}
            </text>
            <text x={x} y={y + 38} textAnchor="middle" fontSize="10" fill="var(--muted)">
              {m ? (received ? "received" : receiving ? "receives" : m.paid ? "paid" : `turn ${i + 1}`) : ""}
            </text>
          </g>
        );
      })}
      <text x={size / 2} y={size / 2 - 4} textAnchor="middle" fontSize="11" fill="var(--muted)">
        {c.phase === "Completed" ? "last pot" : "pot this round"}
      </text>
      <text x={size / 2} y={size / 2 + 18} textAnchor="middle" fontSize="22" fontWeight="600" fill="var(--ink)"
        fontFamily="var(--font-display)">
        {usdc(pot)}
      </text>
    </svg>
  );
}

function Deadline({ c, now }: { c: CircleState; now: number }) {
  if (c.phase === "Joining") return <Stat label="Deadline" value="Not started" sub="Round 1 starts when the last seat is taken" />;
  if (c.phase === "Completed") return <Stat label="Deadline" value="None left" sub="Every round has been paid out" />;
  const left = c.deadline - now;
  if (left > 0) return <Stat label="Round closes in" value={clock(left)} sub={`at ${timeOfDay(c.deadline)}, then ${c.grace} s of grace`} />;
  const grace = c.deadline + c.grace - now;
  if (grace > 0) return <Stat label="Grace period" value={clock(grace)} sub="Payments closed. Unpaid members default when grace ends" />;
  return <Stat label="Round closes in" value="Settling" sub="The collector settles on its next clock tick (about 10 s)" />;
}

export function Hero({ c }: { c?: CircleState }) {
  const now = useNow();
  const pot = c ? c.vaults.reduce((sum, v) => sum + v.pot, 0n) : 0n;
  return (
    <section id="top" className="grid gap-8 pt-10 pb-6 sm:pt-16 lg:grid-cols-[1.4fr_1fr] lg:items-center">
      <div>
        <p className="text-sm font-medium text-ochre">A rotating savings circle (ajo, esusu, susu) on three chains</p>
        <h1 className="mt-3 font-display text-4xl leading-[1.08] font-semibold tracking-tight text-balance sm:text-5xl">
          AjoChain: <em className="font-medium text-accent">the collector you never have to trust.</em>
        </h1>
        <p className="mt-4 max-w-xl text-lg text-muted">
          Members pay into vaults on Base Sepolia and Unichain Sepolia. A Reactive contract on Lasna counts every payment,
          pays the pot the moment the last member pays, and covers late payers from their collateral. No keeper, no bot,
          no server.
        </p>

        <div className="mt-8 grid grid-cols-2 gap-3 xl:grid-cols-4">
          {!c ? (
            Array.from({ length: 4 }, (_, i) => (
              <div key={i} className="rounded-2xl border border-line bg-surface p-4">
                <Skeleton className="h-3 w-16" />
                <Skeleton className="mt-3 block h-7 w-20" />
                <Skeleton className="mt-2 block h-3 w-24" />
              </div>
            ))
          ) : (
            <>
              {c.phase === "Joining" ? (
                <Stat label="Seats" value={`${c.members.length} of ${c.totalMembers}`} sub="joined so far" />
              ) : c.phase === "Completed" ? (
                <Stat label="Rounds" value={`${c.totalRounds} of ${c.totalRounds}`} sub="Complete: everyone received once" />
              ) : (
                <Stat label="Round" value={`${c.round + 1} of ${c.totalRounds}`} sub={`${c.paidCount} of ${c.totalMembers} paid`} />
              )}
              <Stat
                label={c.phase === "Completed" ? `Pot, round ${c.potRound + 1}` : "Pot this round"}
                value={<>{usdc(pot)} <span className="text-base font-normal text-muted">mUSDC</span></>}
                sub={c.vaults.map((v) => `${CHAINS[v.chain].short} ${usdc(v.pot)}`).join(" · ")}
              />
              <Deadline c={c} now={now} />
              <Stat
                label="Clock"
                value={
                  <span className="inline-flex items-center gap-2">
                    <span className={`size-2.5 rounded-full ${c.clockRunning ? "animate-pulse bg-ok" : "bg-muted"}`} aria-hidden />
                    {c.clockRunning ? "Ticking" : "Paused"}
                  </span>
                }
                sub={c.clockRunning ? "CRON10 on Lasna, about every 10 s" : "Starts by itself when a circle activates"}
              />
            </>
          )}
        </div>
      </div>
      <div className="rounded-3xl border border-line bg-surface p-4 sm:p-6">
        {c ? <Ring c={c} /> : <Skeleton className="mx-auto block aspect-square w-full max-w-[280px] rounded-full" />}
        {c && c.phase === "Active" && c.members[c.round] && (
          <p className="mt-2 text-center text-sm text-muted">
            <span className="font-medium text-ink">{nameOf(c.members[c.round].address)}</span> receives round {c.round + 1}
          </p>
        )}
      </div>
    </section>
  );
}
