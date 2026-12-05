# AjoChain: DoraHacks submission

Reactive Omni Buildathon, track **Set It and Forget It**.

| | |
|---|---|
| Project | AjoChain |
| Tagline | The ajo collector you never have to trust. |
| Repository | https://github.com/Midelcodes/ajochain |
| Live dashboard | https://ajochain-production.up.railway.app |
| Demo video (under 3 min) | https://youtu.be/8aG7Qke-xHA |
| DoraHacks build | https://dorahacks.io/build/53377 |
| Chains | Reactive Lasna (5318007), Base Sepolia (84532), Unichain Sepolia (1301) |

## Short description

An ajo (esusu, susu, chama, stokvel: a rotating savings circle) has members pay a fixed amount every round while one member takes the whole pot, in turn. The weak point is the human collector, who holds the money and can vanish, pay late or play favourites. AjoChain replaces the collector with a Reactive contract. Members pay into vaults on Base Sepolia and Unichain Sepolia; AjoReactive on Lasna counts every payment on both chains, pays the pot the moment the last member pays, and when someone misses a deadline, its CRON clock settles the round anyway, covering the missed share from collateral and flagging the defaulter on both chains. No keeper, no bot, no server.

## Execution: the full loop, on-chain

Every row is origin event → Lasna reactive transaction → callback(s). Rounds are numbered from 0, as in [LOOP_TXS.md](LOOP_TXS.md), which also lists every member transaction and the Lasna transaction that recorded it. Latency is from [LATENCY.md](LATENCY.md); "same second" means within the 1 s resolution of block timestamps.

### Circle 10: Base only, 2 members (first proof)

| Step | Origin (Base) | Lasna reactive tx | Callback (Base) | Latency to callback |
|---|---|---|---|---|
| Roster full → activate | [`0x45725679…`](https://sepolia.basescan.org/tx/0x457256797453ba38990763de8c02b6c51410d09ad59ea29c1facb2c502d32020) | [`0x11bd5236…`](https://lasna.reactscan.net/tx/0x11bd52366b48b73945202da4e2c105dc667db75a40d1cc75097314a6abaef1a6) | [`0x78155288…`](https://sepolia.basescan.org/tx/0x781552880b1adb78e02bf168902f1a2d4bdacce862e4902d77fc70cfe281b5f9) | 1 s |
| Round 0: last payment → 200 mUSDC to Ada | [`0xea808232…`](https://sepolia.basescan.org/tx/0xea808232558700642122bf79a494f654580f863ad1f3c261fcf7bc493faed321) | [`0x8d844cb2…`](https://lasna.reactscan.net/tx/0x8d844cb20218cfb6032ca6b15dddb774b5ea849bde6836bc467556c0ef5ead30) | [`0x102196c4…`](https://sepolia.basescan.org/tx/0x102196c4e08ae65980ed02e3c4db09b25b75f56dda9c7248d162240763fc8b01) | 2 s |
| Round 1: last payment → 200 mUSDC to Bola | [`0x6bf769b4…`](https://sepolia.basescan.org/tx/0x6bf769b421fafdec8f07828ee3d9c06a2df070020a35e1f61ae3328f86c20e45) | [`0xb9c3d620…`](https://lasna.reactscan.net/tx/0xb9c3d620f2663b3baf2a2f32b050ff71b149300ee096e2646ef79a783fab2199) | [`0x4fa6a935…`](https://sepolia.basescan.org/tx/0x4fa6a935c0df4fc35e0d849bf11722a1002621117e55022ab195998cc79edc29) | 1 s |

### Circle 1: Base + Unichain, 4 members, 180 s rounds

| Step | Origin | Lasna reactive tx | Callbacks (Base / Unichain) | Latency to callbacks |
|---|---|---|---|---|
| Roster full → activate | Unichain [`0x5fa676cb…`](https://sepolia.uniscan.xyz/tx/0x5fa676cb0fcfb046b543b63ec2e59472dbfb45168b4155a334460dd9f954a0fa) | [`0x3dd2df67…`](https://lasna.reactscan.net/tx/0x3dd2df6768a8fbf206e824ad0d61cf0b95bc5a9078f594840430d01842cf1c6b) | [`0x173c6988…`](https://sepolia.basescan.org/tx/0x173c6988e68d7f46d62002d61578bd94f497d6f2a48347e259f96a1059b9edc4) / [`0x5a435466…`](https://sepolia.uniscan.xyz/tx/0x5a435466dcb708b959415837addbcbd110a614bcf4a969114beb755624d1fb96) | 1 s / 2 s |
| Round 0: last payment → 200 + 200 mUSDC to Ada | Unichain [`0x9d9ba44f…`](https://sepolia.uniscan.xyz/tx/0x9d9ba44fd8c026b5bc9ccf0a5004147b54d0b451b03f043cb97d23dda9f9728d) | [`0x00fbca38…`](https://lasna.reactscan.net/tx/0x00fbca382f26e6826cb374f7139947d2a96870e92b18d534ec113263192bd4dc) | [`0xad5bf685…`](https://sepolia.basescan.org/tx/0xad5bf685ea9105c10d866a6ac5e6cf5913612b2507395a569937cd5300c63afd) / [`0x751a84cf…`](https://sepolia.uniscan.xyz/tx/0x751a84cf21317360e6f6aa080479d700ea54526201fc152f6968a14c33fc3b23) | 1 s / 2 s |
| Round 1: CRON, Dayo defaulted → 200 + 200 mUSDC to Bola | deadline + grace | [`0xcc61f0a6…`](https://lasna.reactscan.net/tx/0xcc61f0a6e0d3d8f298e4e3367ae788b40f3cb147f24f0ecab8364ec7d65ec7fb) | [`0xe0acae52…`](https://sepolia.basescan.org/tx/0xe0acae52214845c72ae849a5bd6e112a50695d0318fb7dc8be81de447095020f) / [`0x04e11512…`](https://sepolia.uniscan.xyz/tx/0x04e11512791c0d241b353cfb59a9876d09655f31e44dc5dc14f3e4b0dd9116cd) | 12 s / 13 s |
| Round 2: CRON, nobody online → 200 + 200 mUSDC to Chidi | deadline + grace | [`0xb080dae4…`](https://lasna.reactscan.net/tx/0xb080dae40976cffce0794fa0ed4f5958dd3ac6e3842f70299a05c79c4750e438) | [`0xd348808f…`](https://sepolia.basescan.org/tx/0xd348808f601e749796cec52bc80e6926816585e9037dadd94f27ce367aa69dec) / [`0x55ce4c04…`](https://sepolia.uniscan.xyz/tx/0x55ce4c047d83abe7638df54360fc315b7dec586de2cdd214017afbfc6e825095) | 9 s / 10 s |
| Round 3: last payment → 200 + 200 mUSDC to Dayo | Unichain [`0x268fe165…`](https://sepolia.uniscan.xyz/tx/0x268fe1654481cec2b780ae7f8ef07e48d66159d87881ed36fdb1fc1e1e07d84d) | [`0xb6ad2502…`](https://lasna.reactscan.net/tx/0xb6ad2502fc1e890cb2e30fbb83dc32c16c8d3d4b5e6fb558b19440541c85ec78) | [`0x667755f4…`](https://sepolia.basescan.org/tx/0x667755f45004d1a96c8c0ab0264990ef2cd6193fd6ec3e704a30adebd6969d23) / [`0x6eb1300f…`](https://sepolia.uniscan.xyz/tx/0x6eb1300f92ca4c850325cefe5e296623762b11b96e104869ae351f62e02f471f) | 1 s / 2 s |

**Round 2 closed with nobody online.** The demo runner had crashed on a public-RPC limit, so no member paid. Eight seconds after deadline + grace, AjoReactive settled the round on its own, each vault covered its two local members from collateral, and Chidi still received a full 200 mUSDC pot on each chain. This is the "set it and forget it" property in practice: the circle kept running while its operator's scripts were down.

**Reputation across circles.** Dayo, flagged in circle 1, then tried to join circle 2 on Base (which shares Base's reputation contract). The join reverted with `HasDefaults(2)`: [`0x08a8cd73…`](https://sepolia.basescan.org/tx/0x08a8cd7350df0268452045f6f4422bc20539cf905d500d5f563fb508fbe00b26).

### Circle 3: Base + Unichain, fresh wallets, 90 s rounds (the recorded demo)

Payout order Ada, Bola, Chidi, Dayo. Dayo skipped round 1; the clock settled it and Bola still received a full pot on both chains. Dayo was then refused by circle 4, which shares circle 3's reputation contract, while a new member, Efe, was accepted.

| Step | Origin | Lasna reactive tx | Callbacks (Base / Unichain) | Latency to callbacks |
|---|---|---|---|---|
| Roster full → activate | Unichain [`0x470a2653…`](https://sepolia.uniscan.xyz/tx/0x470a26532fac109a1acb3f2bafd48790389d90141b27a15c219caabc7036ad84) | [`0x56fdf27a…`](https://lasna.reactscan.net/tx/0x56fdf27a68b6aea0c36d4e9ea52a53b310ba5f7afdb28498c7ece9f23dca277d) | [`0x775a66cd…`](https://sepolia.basescan.org/tx/0x775a66cdf1135bf50b958c101d2db0dea5ca66c4b16228cdf7971ef9365d6ff8) / [`0x23bd45e9…`](https://sepolia.uniscan.xyz/tx/0x23bd45e9811b5ecc28dca465263f328fcd04a0886d54eb3d2399956ac491b5b9) | 1 s / 2 s |
| Round 0: last payment → 200 + 200 mUSDC to Ada | Unichain [`0x95c9b0a0…`](https://sepolia.uniscan.xyz/tx/0x95c9b0a012454476b188824b73640058a8823abcfb35180756c5591935d32bfd) | [`0x1f61fd38…`](https://lasna.reactscan.net/tx/0x1f61fd385383aa28cefa8fe8002a264db1901f3a0865865b7a8748ed7a9d7cfe) | [`0xfb827339…`](https://sepolia.basescan.org/tx/0xfb827339b206d6c2d62025ac2830eb4d29779656e49a34798d1474027e389a30) / [`0x44cf687b…`](https://sepolia.uniscan.xyz/tx/0x44cf687b907d0b682eff27d5c42d7726fbb9a983d2c3dc40cf1e9eae124ea07b) | 1 s / 2 s |
| Round 1: CRON, Dayo defaulted → 200 + 200 mUSDC to Bola | deadline + grace | [`0xf1742ed9…`](https://lasna.reactscan.net/tx/0xf1742ed9367a8860f3e2daee48755e494dfdcb0f83d1e2a2537bf83a8a5f44d6) | [`0x1482f933…`](https://sepolia.basescan.org/tx/0x1482f9333265c000283fe7b38f3f467daae53e3a950955195f43b01555cd8a0f) / [`0xb9efa1a2…`](https://sepolia.uniscan.xyz/tx/0xb9efa1a20d476fd219ca31fb062612ccae6c0ed8f47b16518dd4b6b2a3be4a50) | 12 s / 13 s |
| Round 2: last payment → 200 + 200 mUSDC to Chidi | Unichain [`0x4a05c257…`](https://sepolia.uniscan.xyz/tx/0x4a05c25766ccfd2bde7964948f14697c1f6947349b8a12c471723d6f4babf076) | [`0xe330ca39…`](https://lasna.reactscan.net/tx/0xe330ca390ed012c5cdcbd9834990ef0aab74856b4a9420bbb9535b253803ea9c) | [`0xf8fd884f…`](https://sepolia.basescan.org/tx/0xf8fd884fb5d3b4aaa83a1d219688c6c34c4b6d8e20b6cf5ed1c969fa0ff02655) / [`0xc28c7950…`](https://sepolia.uniscan.xyz/tx/0xc28c795081682b0ad6c333bc629a3dcc4d5fa813155e778759a7b5fceeb898c6) | 2 s / 3 s |
| Round 3: last payment → 200 + 200 mUSDC to Dayo | Unichain [`0x01b5bba0…`](https://sepolia.uniscan.xyz/tx/0x01b5bba07aa0cbac53c6d603e7ef3e37d857cfa84118b6ea65de62a5d2008128) | [`0xa8df74c7…`](https://lasna.reactscan.net/tx/0xa8df74c708540b7a6efdcacd17a37ea7cd60ffbbb146dc324668b5038f509265) | [`0xa46992e7…`](https://sepolia.basescan.org/tx/0xa46992e768d3c643eeee505315acdf63e03259daf22ab44f64a0f0fca19ad1b4) / [`0x29912c34…`](https://sepolia.uniscan.xyz/tx/0x29912c3425f76d949da2b911838b7f4dc1138a49e55950648ee5e72a72f71a22) | 1 s / 2 s |
| Circle 4 (shares circle 3's reputation): Dayo refused, Efe accepted | [`0x30a5cbfd…`](https://sepolia.basescan.org/tx/0x30a5cbfd668fcc5a8747ae770eed2c9676b89e6d45171f91ea0bb80ba858a9f9) (`HasDefaults(1)`) / [`0x9282a317…`](https://sepolia.basescan.org/tx/0x9282a317819bc2979f833a20004bbc5486a3fbe779b8f84daf1dbbaffbd3e517) | - | - | - |

### Latency summary

| Trigger | Trigger → Lasna decision | Trigger → pot paid |
|---|---|---|
| Last join or last contribution (circles 10, 1 and 3: 3 activations, 7 rounds) | same second | Base 1–2 s, Unichain 2–3 s |
| Deadline + grace, CRON10 clock (circle 1 rounds 1 and 2, circle 3 round 1) | 8–11 s | Base 9–12 s, Unichain 10–13 s |

The clock path waits for the next CRON10 tick, about every 10 s.

## Integration: what the Reactive contract does

AjoReactive ([`0x3b845db8…`](https://lasna.reactscan.net/address/0x3b845db881c5517fa8a02529521a5513e6495dcd) on Lasna) is the only decision maker. The vaults hold money and check its instructions; they never decide anything on their own.

- **Subscriptions.** `registerCircle` subscribes to `MemberJoined` and `Contributed` on each of the circle's vaults: four subscriptions for a two-chain circle.
- **`react()` keeps the state.** It dedupes logs by (chain, tx, log index), accepts events only from the registered (chain, vault) pairs, records the roster and payout order in arrival order, counts each round's payments across both chains, and ignores payments for the wrong round or from the wrong chain.
- **Callbacks to two chains.** When the roster fills it requests `activate` on both vaults; when the last member pays, or a deadline passes, it requests `settleRound` on both vaults with the same recipient, defaulter list and next deadline. Callbacks go through `requestCallbackV_1_0`, with gas limits of 1,000,000 (`activate`) and 1,500,000 (`settleRound`).
- **Its own clock.** It subscribes to CRON10 from inside `react()` when a circle activates and unsubscribes after the last live circle completes, so no one has to turn deadlines on or off. Circle 1's rounds 1 and 2 and circle 3's round 1 were closed by CRON ticks.
- **Events for every decision** (`MemberRecorded`, `ContributionCounted`, `RoundSettled`, `CallbackRequested`), which the dashboard and LOOP_TXS.md read back.

## Usefulness

Rotating savings circles are a common way to save across West Africa and beyond, under many names. They run on trust in the collector. AjoChain keeps the social format and removes the trust:

- Nobody holds the pot. Each vault pays out only when Lasna says the round is complete.
- A missed payment no longer shortchanges the recipient: collateral covers it, automatically, on time.
- A default follows the member: every vault sharing that chain's reputation contract refuses them.
- Members can be on different chains and still save together. Each chain pays out what it holds; nothing is bridged.

## Craft

- **Contracts:** 4 small contracts with NatSpec, custom errors, SafeERC20 and ReentrancyGuard. 57 Foundry tests cover joins, activation, contributions, settlement, defaults, reputation, callbacks from the wrong sender, repeated and out-of-order callbacks, the CRON clock, and full circles on one and two chains.
- **Gas headroom:** `activate` used at most 314,880 of its 1,000,000 limit end to end, `settleRound` 148,634 of 1,500,000 ([GAS.md](GAS.md)).
- **Dashboard:** a static page reading all three chains live (no backend, no mock data): circle summary, members, the cross-chain loop feed with latency badges, wallet actions, and every contract address.
- **Docs:** [README](../README.md), [ADDRESSES.md](ADDRESSES.md), [LOOP_TXS.md](LOOP_TXS.md), [LATENCY.md](LATENCY.md), [GAS.md](GAS.md), [DEMO_SCRIPT.md](DEMO_SCRIPT.md). The demo runner regenerates LOOP_TXS.md and LATENCY.md from each live run.

## Design points

- **Collateral = (rounds − 1) × contribution.** 4 members at 100 mUSDC lock 300 each. Whoever receives the pot in round 0 could stop paying; 300 covers their remaining three rounds, so early recipients are fully collateralised and the circle is never short.
- **The collector decides, each vault checks.** A vault takes a defaulter's collateral only if its own records agree the member didn't pay there this round. Settled rounds are ignored; a round ahead of the vault's reverts, so a missed callback is visible on-chain.
- **`withdrawEth` touches the ETH fee float only.** A vault owner can withdraw the vault's native ETH, which only pays Reactive callback fees. It cannot move mUSDC: contributions and collateral leave a vault only through pot payouts and refunds triggered by AjoReactive.
- **Timestamps, not block numbers.** Base Sepolia makes a block every 200 ms. Vaults refuse payments after the deadline; the collector waits 20 s more before declaring defaults, so an accepted payment always counts.

## Deployed contracts

Full list with setup transactions: [ADDRESSES.md](ADDRESSES.md).

| Chain | Contract | Address |
|---|---|---|
| Lasna | AjoReactive | [`0x3b845db881c5517fa8a02529521a5513e6495dcd`](https://lasna.reactscan.net/address/0x3b845db881c5517fa8a02529521a5513e6495dcd) |
| Base Sepolia | AjoCircle, circle 3 | [`0x9846c37043883b435bbfafd0932c40f46edff79e`](https://sepolia.basescan.org/address/0x9846c37043883b435bbfafd0932c40f46edff79e) |
| Unichain Sepolia | AjoCircle, circle 3 | [`0xabeae7288d5be06f1bbc3f881b32a3935a5184aa`](https://sepolia.uniscan.xyz/address/0xabeae7288d5be06f1bbc3f881b32a3935a5184aa) |
| Base Sepolia | AjoCircle, circle 1 | [`0xd883fa4471358febd03a35185364f69230768791`](https://sepolia.basescan.org/address/0xd883fa4471358febd03a35185364f69230768791) |
| Unichain Sepolia | AjoCircle, circle 1 | [`0x65d5fa055fb9a97ab0acfd7db2dc881f98bb4c29`](https://sepolia.uniscan.xyz/address/0x65d5fa055fb9a97ab0acfd7db2dc881f98bb4c29) |
| Base Sepolia | AjoCircle, circle 10 | [`0x65d5fa055fb9a97ab0acfd7db2dc881f98bb4c29`](https://sepolia.basescan.org/address/0x65d5fa055fb9a97ab0acfd7db2dc881f98bb4c29) |
| Base Sepolia | AjoCircle, circle 2 (reputation check) | [`0x78bcc0cd9c74e678c138e68c29d5d3995a91d60b`](https://sepolia.basescan.org/address/0x78bcc0cd9c74e678c138e68c29d5d3995a91d60b) |
| Base Sepolia | AjoCircle, circle 4 (reputation check) | [`0xc03c21a98ed68c63ea936771fb4ca5650d451050`](https://sepolia.basescan.org/address/0xc03c21a98ed68c63ea936771fb4ca5650d451050) |
| Base Sepolia | AjoReputation (circles 1, 2, 10) | [`0x3d87a4a45f37cc5f49fb4d1a9cd1a1f68bc3f983`](https://sepolia.basescan.org/address/0x3d87a4a45f37cc5f49fb4d1a9cd1a1f68bc3f983) |
| Unichain Sepolia | AjoReputation (circle 1) | [`0x3d87a4a45f37cc5f49fb4d1a9cd1a1f68bc3f983`](https://sepolia.uniscan.xyz/address/0x3d87a4a45f37cc5f49fb4d1a9cd1a1f68bc3f983) |
| Base Sepolia | AjoReputation (circles 3, 4) | [`0x5b76a50c09acce799688fe309aa29441e1b4d237`](https://sepolia.basescan.org/address/0x5b76a50c09acce799688fe309aa29441e1b4d237) |
| Unichain Sepolia | AjoReputation (circle 3) | [`0xd883fa4471358febd03a35185364f69230768791`](https://sepolia.uniscan.xyz/address/0xd883fa4471358febd03a35185364f69230768791) |
| Base Sepolia / Unichain Sepolia | MockUSDC | [`0x3b845db881c5517fa8a02529521a5513e6495dcd`](https://sepolia.basescan.org/address/0x3b845db881c5517fa8a02529521a5513e6495dcd) |

Repeated addresses on different chains are different contracts: one deployer at the same nonce gets the same address on every chain.

Callback proxies used: Base Sepolia `0x476F44b11F5C942c58f4c8E3d0300E5710743585`, Unichain Sepolia `0x775c9B990ADe401060B78D0e98684eEf8d2466C1`.

## Built with

Solidity 0.8.29, Foundry, reactive-lib-omni, OpenZeppelin; TypeScript and viem for deployment and the demo runner; Vite, React, wagmi and Tailwind for the dashboard, hosted on Railway.
