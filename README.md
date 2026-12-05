# AjoChain

**The ajo collector you never have to trust.** One rotating savings circle across Base Sepolia and Unichain Sepolia. A Reactive contract on Lasna counts every contribution on both chains, pays the pot the moment the last member pays, and covers late payers from their collateral. No keeper, no bot, no server.

Built for the Reactive Omni Buildathon (DoraHacks), track "Set It and Forget It".

**[Live dashboard](https://ajochain-production.up.railway.app)** · **[Demo video](https://youtu.be/8aG7Qke-xHA)** · DoraHacks build: https://dorahacks.io/build/53377 · [Addresses](docs/ADDRESSES.md) · [Loop transactions](docs/LOOP_TXS.md) · [Latency](docs/LATENCY.md) · [Submission](docs/SUBMISSION.md)

## The problem

An ajo (also called esusu, susu, chama or stokvel; in general a ROSCA) is a savings circle. Every member pays a fixed amount each round, and one member takes the whole pot, in turn, until everyone has received it once. Millions of people save this way. The weak point is the human collector, who holds the money and can vanish, pay late or play favourites.

AjoChain replaces the collector with a reactive contract.

## How it works

```
 Base Sepolia                     Reactive Lasna                    Unichain Sepolia
 AjoCircle vault                  AjoReactive (the collector)       AjoCircle vault
 (Ada, Bola)                                                        (Chidi, Dayo)

 join() / contribute() ──event──▶ react(): roster, tally, clock ◀──event── join() / contribute()
                                   │
 activate() / settleRound() ◀──callback──┴──callback──▶ activate() / settleRound()
```

1. **Join.** Members lock collateral in the vault on their home chain. Each `MemberJoined` event reaches AjoReactive on Lasna, which records the payout order in arrival order. When the roster is full it sends an `activate` callback to both vaults and subscribes to the CRON10 clock.
2. **Contribute.** Members pay each round on their home chain. AjoReactive counts each `Contributed` event, accepting only events from the registered vaults. The moment the last member pays, it sends `settleRound` to both vaults, and each vault pays its share of the pot to that round's recipient.
3. **Late payers.** A vault refuses payments after the deadline. If someone hasn't paid by deadline + grace, the next CRON tick settles the round anyway. Each vault covers its own local defaulters from their collateral, so the pot stays whole, and flags every defaulter in an on-chain reputation contract on both chains.
4. **Finish.** After the last round each vault refunds whatever collateral each member still has, and AjoReactive unsubscribes from the clock.

Nobody runs a server. Member transactions and the Reactive Network's CRON ticks drive everything.

## One loop, end to end

Circle 1, round 0 (rounds are numbered from 0 here and in [LOOP_TXS.md](docs/LOOP_TXS.md); the dashboard counts from 1). Dayo's payment on Unichain was the last one:

| Step | Chain | Transaction |
|---|---|---|
| Dayo pays the last contribution | Unichain Sepolia | [`0x9d9ba44f…`](https://sepolia.uniscan.xyz/tx/0x9d9ba44fd8c026b5bc9ccf0a5004147b54d0b451b03f043cb97d23dda9f9728d) |
| AjoReactive counts it, sees 4 of 4, requests `settleRound` on both vaults | Lasna | [`0x00fbca38…`](https://lasna.reactscan.net/tx/0x00fbca382f26e6826cb374f7139947d2a96870e92b18d534ec113263192bd4dc) |
| Base vault pays Ada 200 mUSDC (1 s after the payment) | Base Sepolia | [`0xad5bf685…`](https://sepolia.basescan.org/tx/0xad5bf685ea9105c10d866a6ac5e6cf5913612b2507395a569937cd5300c63afd) |
| Unichain vault pays Ada 200 mUSDC (2 s after the payment) | Unichain Sepolia | [`0x751a84cf…`](https://sepolia.uniscan.xyz/tx/0x751a84cf21317360e6f6aa080479d700ea54526201fc152f6968a14c33fc3b23) |

And a round closed by the clock instead of a payment (circle 1, round 1, Dayo did not pay):

| Step | Chain | Transaction |
|---|---|---|
| CRON tick 10 s after deadline + grace: AjoReactive settles with Dayo as defaulter | Lasna | [`0xcc61f0a6…`](https://lasna.reactscan.net/tx/0xcc61f0a6e0d3d8f298e4e3367ae788b40f3cb147f24f0ecab8364ec7d65ec7fb) |
| Base vault pays Bola 200 mUSDC, flags Dayo | Base Sepolia | [`0xe0acae52…`](https://sepolia.basescan.org/tx/0xe0acae52214845c72ae849a5bd6e112a50695d0318fb7dc8be81de447095020f) |
| Unichain vault takes 100 mUSDC of Dayo's collateral, pays Bola 200 mUSDC, flags Dayo | Unichain Sepolia | [`0x04e11512…`](https://sepolia.uniscan.xyz/tx/0x04e11512791c0d241b353cfb59a9876d09655f31e44dc5dc14f3e4b0dd9116cd) |

Later, Dayo tried to join circle 2 on Base, which shares Base's reputation contract. The join reverted with `HasDefaults(2)`: [`0x08a8cd73…`](https://sepolia.basescan.org/tx/0x08a8cd7350df0268452045f6f4422bc20539cf905d500d5f563fb508fbe00b26).

## Live on testnet

All addresses are in [docs/ADDRESSES.md](docs/ADDRESSES.md). Every loop's hashes (origin event, then the Lasna reactive transaction, then the callbacks) are in [docs/LOOP_TXS.md](docs/LOOP_TXS.md), with timings in [docs/LATENCY.md](docs/LATENCY.md).

- **Circle 10** (Base only, 2 members): the first live proof. Both rounds settled on the last payment, with callbacks landing 1–2 s after the triggering transaction.
- **Circle 1** (Base + Unichain, 4 members, 180 s rounds): Dayo missed round 1, and the clock settled that round with Dayo's share taken from collateral.
  - **Round 2 closed with nobody online: the collector settled it from collateral on its own.** The demo runner had crashed on a public-RPC limit, so no member paid. Eight seconds after deadline + grace, AjoReactive settled the round by itself ([Lasna tx](https://lasna.reactscan.net/tx/0xb080dae40976cffce0794fa0ed4f5958dd3ac6e3842f70299a05c79c4750e438)), covered all four members from collateral, and paid Chidi a full 200 mUSDC pot on both chains ([Base](https://sepolia.basescan.org/tx/0xd348808f601e749796cec52bc80e6926816585e9037dadd94f27ce367aa69dec), [Unichain](https://sepolia.uniscan.xyz/tx/0x55ce4c047d83abe7638df54360fc315b7dec586de2cdd214017afbfc6e825095)). Every member was flagged for that round, so these wallets can't join new circles that use the same reputation contracts.
- **Circle 2** (Base, not registered on Lasna): shares Base's reputation contract and refused Dayo (above).
- **Circle 3** (Base + Unichain, fresh wallets, 90 s rounds): the circle recorded for the demo video. All four rounds paid out on both chains:
  - Rounds 0, 2 and 3 settled on the last payment, with callbacks 1–3 s later (round 0: Lasna [`0x1f61fd38…`](https://lasna.reactscan.net/tx/0x1f61fd385383aa28cefa8fe8002a264db1901f3a0865865b7a8748ed7a9d7cfe), Base [`0xfb827339…`](https://sepolia.basescan.org/tx/0xfb827339b206d6c2d62025ac2830eb4d29779656e49a34798d1474027e389a30), Unichain [`0x44cf687b…`](https://sepolia.uniscan.xyz/tx/0x44cf687b907d0b682eff27d5c42d7726fbb9a983d2c3dc40cf1e9eae124ea07b)).
  - Dayo skipped round 1. A CRON tick settled it 11 s after deadline + grace ([`0xf1742ed9…`](https://lasna.reactscan.net/tx/0xf1742ed9367a8860f3e2daee48755e494dfdcb0f83d1e2a2537bf83a8a5f44d6)), took Dayo's share from collateral on Unichain, and paid Bola a full pot on both chains ([Base](https://sepolia.basescan.org/tx/0x1482f9333265c000283fe7b38f3f467daae53e3a950955195f43b01555cd8a0f), [Unichain](https://sepolia.uniscan.xyz/tx/0xb9efa1a20d476fd219ca31fb062612ccae6c0ed8f47b16518dd4b6b2a3be4a50)).
  - Circle 4 on Base shares circle 3's reputation contract: Dayo's join reverted with `HasDefaults(1)` ([`0x30a5cbfd…`](https://sepolia.basescan.org/tx/0x30a5cbfd668fcc5a8747ae770eed2c9676b89e6d45171f91ea0bb80ba858a9f9)), and a new member, Efe, joined ([`0x9282a317…`](https://sepolia.basescan.org/tx/0x9282a317819bc2979f833a20004bbc5486a3fbe779b8f84daf1dbbaffbd3e517)).

### Measured latency

From block timestamps (1 s resolution, chain clocks within about a second). Full table in [LATENCY.md](docs/LATENCY.md).

| Trigger | Trigger → Lasna decision | Trigger → pot paid |
|---|---|---|
| Last join or last contribution (circles 10, 1 and 3: 3 activations, 7 rounds) | same second | Base 1–2 s, Unichain 2–3 s |
| Deadline + grace, CRON10 clock (circle 1 rounds 1 and 2, circle 3 round 1) | 8–11 s | Base 9–12 s, Unichain 10–13 s |

The clock path waits for the next CRON10 tick, which comes about every 10 s.

## Design points

- **Collateral = (rounds − 1) × contribution.** With 4 members paying 100 mUSDC, each locks 300. Whoever receives the pot in round 0 could stop paying afterwards. 300 covers their remaining three rounds, so early recipients are fully collateralised and the other members are never short. A default takes at most one contribution, or whatever collateral is left.
- **The collector decides; each vault checks.** Before taking a defaulter's collateral, a vault confirms on its own records that the member really didn't pay on that chain this round. A round that was already settled is ignored. A round ahead of the vault's own reverts, so a missed callback shows on-chain instead of being skipped silently.
- **Timing uses timestamps, never block numbers.** Base Sepolia makes a block every 200 ms. A vault refuses payments after the deadline, while the collector waits deadline + grace (20 s) before declaring defaults. So any payment a vault accepts reaches Lasna before enforcement.
- **Cross-chain reputation.** Both vaults receive the same defaulter list and flag it in their chain's `AjoReputation`. Vaults on one chain can share an `AjoReputation`, and `join()` refuses anyone with a record in it.
- **`withdrawEth` touches the ETH fee float only.** A vault's owner can withdraw the vault's native ETH, which exists only to pay Reactive callback fees. `withdrawEth` cannot move mUSDC: contributions and collateral leave a vault only through pot payouts and collateral refunds, both triggered by AjoReactive's callbacks. `coverDebt()` is open to anyone and only pays the vault's own callback debt from that float.
- **Each chain pays what it holds.** A recipient receives that round's Base pot on Base and its Unichain pot on Unichain. Nothing is bridged.

## Dashboard

[ajochain-production.up.railway.app](https://ajochain-production.up.railway.app) is a static page (Vite, React, wagmi, viem) that reads everything from the three chains: no backend, no mock data.

- **Hero:** round, pot this round across both vaults, countdown to the deadline and grace, and whether the CRON clock is ticking.
- **Members:** home chain, collateral locked, paid this round, defaults on each chain, payout turn; the recipient is highlighted.
- **Live loop:** every vault and AjoReactive event in one timeline with explorer links and latency badges.
- **Take part:** faucet, approve, join and contribute from your own wallet, on your home chain.
- **Verify it yourself:** every contract address with explorer links.

It opens on the latest registered circle; `?circle=1` (or the dropdown) shows older ones. Logs are read from each contract's deployment block in 2,000-block chunks, then polled every 4 s.

## Repository

```
contracts/   Foundry: AjoCircle, AjoReactive, AjoReputation, MockUSDC + 57 tests
scripts/     TypeScript + viem: wallets, deploy, fund, demo runner, reports, dashboard config
web/         dashboard (Vite + React + wagmi), deployed on Railway
docs/        ADDRESSES, LOOP_TXS, LATENCY, GAS, DEMO_SCRIPT, SUBMISSION
deployments/ testnet.json (addresses) and runs/ (recorded demo runs)
```

Some addresses repeat across chains (for example AjoReactive on Lasna and MockUSDC on Base and Unichain are all `0x3b845d…`). They are different contracts: one deployer at the same nonce produces the same address on every chain.

## Run it yourself

Requirements: Foundry, Node 22.

```bash
git clone --recurse-submodules https://github.com/Midelcodes/ajochain && cd ajochain
(cd contracts && npm install && forge build && forge test)
(cd scripts && npm install)
cd scripts
npm run wallets               # creates .env with a deployer and member wallets (prints addresses only)
npm run preflight             # checks RPCs, callback proxies and the Lasna system contract
# fund the deployer: Base Sepolia ETH, Unichain Sepolia ETH, lREACT on Lasna
npm run deploy -- proof       # AjoReactive on Lasna + a Base-only circle
npm run fund -- members
npm run demo -- proof         # runs the circle and writes docs/LOOP_TXS.md and docs/LATENCY.md
npm run webconfig             # regenerates web/src/config.ts from deployments/testnet.json
```

Dashboard:

```bash
cd web && npm install
npm run dev                   # http://localhost:5173
npm run build && npm run start   # what Railway runs (needs PORT set)
```

The dashboard bundle reads only the committed `web/src/config.ts` (addresses and deployment blocks). Nothing from `.env` reaches it.

## Tests and gas

57 Foundry tests cover joins, activation, contributions, settlement, defaults, reputation, callbacks from the wrong sender, repeated and out-of-order callbacks, the CRON clock, and full circles on one and two chains. Measured callback gas stays well under the limits AjoReactive sets: `activate` used at most 314,880 of 1,000,000 end to end, and `settleRound` 148,634 of 1,500,000. Details in [docs/GAS.md](docs/GAS.md).

## Limits

- Testnets only, with MockUSDC (open faucet). There is no real money anywhere in this project.
- Payout order is the order in which joins reach the collector. There is no bidding or negotiated order.
- Defaults are recorded per chain, per reputation contract, and there is no way to clear them. The circle 1 wallets keep their records, which is why circle 3 uses fresh wallets and a fresh reputation contract.
