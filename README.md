# AjoChain

**The ajo collector you never have to trust.** One rotating savings circle across Base Sepolia and Unichain Sepolia. A Reactive contract on Lasna counts every contribution on both chains, pays the pot the moment the last member pays, and covers late payers from their collateral. No keeper, no bot, no server.

Built for the Reactive Omni Buildathon (DoraHacks), track "Set It and Forget It".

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

1. **Join.** Members lock collateral in the vault on their home chain. Each `MemberJoined` event reaches AjoReactive on Lasna, which records the payout order in arrival order. When the roster is full it sends an `activate` callback to both vaults and starts a CRON clock.
2. **Contribute.** Members pay each round on their home chain. AjoReactive counts each `Contributed` event, accepting only events from the registered vaults. The moment the last member pays, it sends `settleRound` to both vaults, and each vault pays its share of the pot to that round's recipient.
3. **Late payers.** A vault refuses payments after the deadline. If someone hasn't paid by deadline + grace, the CRON clock triggers settlement anyway. Each vault covers its own local defaulters from their collateral, so the pot stays whole, and flags every defaulter in an on-chain reputation contract on both chains.
4. **Finish.** After the last round each vault refunds whatever collateral each member still has, and AjoReactive switches its clock off.

Nobody runs a server. Member transactions and the Reactive Network's CRON ticks drive everything.

## Live on testnet

All addresses are in [docs/ADDRESSES.md](docs/ADDRESSES.md), and every loop's transaction hashes (origin event, then the Lasna reactive transaction, then the callback) are in [docs/LOOP_TXS.md](docs/LOOP_TXS.md), with timings in [docs/LATENCY.md](docs/LATENCY.md).

- **Circle 10** (Base only): the first live proof. Both rounds settled on the last payment, with callbacks landing about 1–2 s after the triggering transaction.
- **Circle 1** (Base + Unichain, 4 members): Dayo missed round 1, and the clock settled that round with Dayo's share taken from collateral.
  - **Round 2 closed with nobody online: the collector settled it from collateral on its own.** The demo runner had crashed on a public-RPC limit, so no member paid. After deadline + grace, AjoReactive settled the round by itself, covered all four members from collateral, and paid the recipient a full pot on both chains. Every member was flagged for that round, so these wallets can't join new circles that use the same reputation contracts.
- **Circle 3** (Base + Unichain, fresh wallets, 90 s rounds): the circle recorded for the demo video.

## Design points

- **Collateral = (rounds − 1) × contribution.** With 4 members paying 100 mUSDC, each locks 300. Whoever receives the pot in round 0 could stop paying afterwards. 300 covers their remaining three rounds, so early recipients are fully collateralised and the other members are never short. A default takes at most one contribution, or whatever collateral is left.
- **The collector decides; each vault checks.** Before taking a defaulter's collateral, a vault confirms on its own records that the member really didn't pay on that chain this round. A round that was already settled is ignored. A round ahead of the vault's own reverts, so a missed callback shows on-chain instead of being skipped silently.
- **Timing uses timestamps, never block numbers.** Base Sepolia makes a block every 200 ms. A vault refuses payments after the deadline, while the collector waits deadline + grace (20 s) before declaring defaults. So any payment a vault accepts reaches Lasna before enforcement.
- **Cross-chain reputation.** Both vaults receive the same defaulter list and flag it in their chain's `AjoReputation`. Every vault on a chain shares that contract, and `join()` refuses anyone with a record.
- **Vault owner powers are limited to gas money.** `AjoCircle.withdrawEth` can only withdraw the vault's native ETH, which is the float that pays callback fees. It cannot touch mUSDC, contributions or member collateral. Those leave a vault only through pot payouts and collateral refunds.
- **Each chain pays what it holds.** A recipient receives that round's Base pot on Base and its Unichain pot on Unichain. Nothing is bridged.

## Repository

```
contracts/   Foundry: AjoCircle, AjoReactive, AjoReputation, MockUSDC + 57 tests
scripts/     TypeScript + viem: wallets, deploy, fund, demo runner, reports
web/         dashboard (Vite + React + wagmi)
docs/        ADDRESSES, LOOP_TXS, LATENCY, GAS
deployments/ testnet.json (addresses) and runs/ (recorded demo runs)
```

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
```

Gas figures are in [docs/GAS.md](docs/GAS.md).
