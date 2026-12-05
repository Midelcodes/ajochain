# Demo script

The demo video is under 3 minutes (target 160 s) and shows one live circle, circle 3, from first join to final payout. Nobody touches the screen during the run: `scripts/src/record.ts` films the [live dashboard](https://ajochain-production.up.railway.app/?circle=3) in headless Chrome while `npm run demo -- clean --skip dayo:1` sends the member transactions, and it scrolls to whatever the demo is doing. `scripts/src/video.ts` then cuts the mp4 and burns in the captions.

Video: https://youtu.be/8aG7Qke-xHA

## The circle

- Circle 3: 4 fresh wallets (Ada and Bola on Base Sepolia, Chidi and Dayo on Unichain Sepolia), 100 mUSDC per round, 300 mUSDC collateral each, 90 s rounds, 20 s grace.
- Vaults: Base [`0x9846c370…`](https://sepolia.basescan.org/address/0x9846c37043883b435bbfafd0932c40f46edff79e), Unichain [`0xabeae728…`](https://sepolia.uniscan.xyz/address/0xabeae7288d5be06f1bbc3f881b32a3935a5184aa). Collector: AjoReactive on Lasna [`0x3b845db8…`](https://lasna.reactscan.net/address/0x3b845db881c5517fa8a02529521a5513e6495dcd).
- A fresh AjoReputation on each chain (Base [`0x5b76a50c…`](https://sepolia.basescan.org/address/0x5b76a50c09acce799688fe309aa29441e1b4d237), Unichain [`0xd883fa44…`](https://sepolia.uniscan.xyz/address/0xd883fa4471358febd03a35185364f69230768791)), so nobody starts with a record from earlier runs.
- Circle 4 on Base ([`0xc03c21a9…`](https://sepolia.basescan.org/address/0xc03c21a98ed68c63ea936771fb4ca5650d451050)) shares the Base reputation contract and is used only for the final reputation check.

## Shot list

Times are for the finished cut. The deadline wait in round 1 is sped up (6× by default, up to 20× if needed to stay under target); everything else plays at up to 2×. The dashboard counts rounds from 1, while the scripts and `LOOP_TXS.md` count from 0. The table uses the scripts' numbering, with the dashboard's in brackets. In the recorded run the joins reached Lasna in the order Ada, Bola, Chidi, Dayo, which set the payout order.

| # | Cut (approx.) | On screen | Caption | What it proves |
|---|---|---|---|---|
| 1 | 0:00–0:20 | Dashboard hero, then the member cards filling as Ada, Bola, Chidi and Dayo join on their home chains. Feed: `MemberJoined` on Base and Unichain, "Collector seated …" on Lasna. | 4 members join across Base + Unichain | One roster across two chains, kept on Lasna. |
| 2 | 0:20–0:30 | Feed: "Roster full: circle activated" (Lasna), then both vaults activated. Hero switches to round 1 with a countdown; clock shows Ticking. | (continues) | `react()` sent `activate` callbacks to both chains and subscribed to CRON10 itself. |
| 3 | 0:30–0:50 | Round 0 [1]: four payments. The last one is followed within about 2 s by "Round 1 settled" on Lasna and "Pot paid to Ada" on Base and Unichain, each with a latency badge. | Last payment → pot paid in ~2 s, no keeper | The pot moves the moment the last member pays. |
| 4 | 0:50–1:20 | Round 1 [2]: Ada, Bola and Chidi pay; Dayo does not. Countdown runs out, grace runs out (sped up). During the wait, the round-0 Lasna reactive tx and the Base callback tx are shown on the explorers at normal speed. | Dayo misses → Reactive cron + collateral cover it | The loop is on-chain: origin → Lasna → callback. |
| 5 | 1:20–1:35 | A CRON tick settles round 1 [2]: "Round 2 settled, unpaid: Dayo", "Dayo's share covered from collateral" on Unichain, "Dayo flagged" on both chains, "Pot paid to Bola" on both. Dayo's card shows less collateral and 1 default on each chain. | (continues) | Late payers are covered without anyone online; reputation is written on both chains. |
| 6 | 1:35–2:10 | Rounds 2 and 3 [3 and 4]: everyone pays, pots paid to Chidi, then Dayo. Final round refunds the remaining collateral; feed shows "Circle completed" and "Clock stopped". | Last payment → pot paid in ~2 s, no keeper | Every member received the pot once; the clock turns itself off. |
| 7 | 2:10–2:30 | Members section, then the Base explorer: Dayo's join to circle 4 reverts (`HasDefaults`), and Efe's join succeeds. | Dayo rejected everywhere, Efe accepted | The default follows Dayo to other circles that share the reputation contract. |
| 8 | 2:30–2:40 | "Verify it yourself": every contract with explorer links. | | Judges can check everything. |

## Transactions from the recorded run

| Moment | Origin | Lasna reactive tx | Callback(s) |
|---|---|---|---|
| Roster full → activate | Unichain [`0x470a2653…`](https://sepolia.uniscan.xyz/tx/0x470a26532fac109a1acb3f2bafd48790389d90141b27a15c219caabc7036ad84) | [`0x56fdf27a…`](https://lasna.reactscan.net/tx/0x56fdf27a68b6aea0c36d4e9ea52a53b310ba5f7afdb28498c7ece9f23dca277d) | [`0x775a66cd…`](https://sepolia.basescan.org/tx/0x775a66cdf1135bf50b958c101d2db0dea5ca66c4b16228cdf7971ef9365d6ff8) / [`0x23bd45e9…`](https://sepolia.uniscan.xyz/tx/0x23bd45e9811b5ecc28dca465263f328fcd04a0886d54eb3d2399956ac491b5b9) |
| Round 0: last payment → pot paid | Unichain [`0x95c9b0a0…`](https://sepolia.uniscan.xyz/tx/0x95c9b0a012454476b188824b73640058a8823abcfb35180756c5591935d32bfd) | [`0x1f61fd38…`](https://lasna.reactscan.net/tx/0x1f61fd385383aa28cefa8fe8002a264db1901f3a0865865b7a8748ed7a9d7cfe) | [`0xfb827339…`](https://sepolia.basescan.org/tx/0xfb827339b206d6c2d62025ac2830eb4d29779656e49a34798d1474027e389a30) / [`0x44cf687b…`](https://sepolia.uniscan.xyz/tx/0x44cf687b907d0b682eff27d5c42d7726fbb9a983d2c3dc40cf1e9eae124ea07b) |
| Round 1: deadline, Dayo defaulted | deadline + grace | [`0xf1742ed9…`](https://lasna.reactscan.net/tx/0xf1742ed9367a8860f3e2daee48755e494dfdcb0f83d1e2a2537bf83a8a5f44d6) | [`0x1482f933…`](https://sepolia.basescan.org/tx/0x1482f9333265c000283fe7b38f3f467daae53e3a950955195f43b01555cd8a0f) / [`0xb9efa1a2…`](https://sepolia.uniscan.xyz/tx/0xb9efa1a20d476fd219ca31fb062612ccae6c0ed8f47b16518dd4b6b2a3be4a50) |
| Round 3: final payout | Unichain [`0x01b5bba0…`](https://sepolia.uniscan.xyz/tx/0x01b5bba07aa0cbac53c6d603e7ef3e37d857cfa84118b6ea65de62a5d2008128) | [`0xa8df74c7…`](https://lasna.reactscan.net/tx/0xa8df74c708540b7a6efdcacd17a37ea7cd60ffbbb146dc324668b5038f509265) | [`0xa46992e7…`](https://sepolia.basescan.org/tx/0xa46992e768d3c643eeee505315acdf63e03259daf22ab44f64a0f0fca19ad1b4) / [`0x29912c34…`](https://sepolia.uniscan.xyz/tx/0x29912c3425f76d949da2b911838b7f4dc1138a49e55950648ee5e72a72f71a22) |
| Circle 4: Dayo refused / Efe accepted | [`0x30a5cbfd…`](https://sepolia.basescan.org/tx/0x30a5cbfd668fcc5a8747ae770eed2c9676b89e6d45171f91ea0bb80ba858a9f9) (`HasDefaults(1)`) / [`0x9282a317…`](https://sepolia.basescan.org/tx/0x9282a317819bc2979f833a20004bbc5486a3fbe779b8f84daf1dbbaffbd3e517) | - | - |

`npm run demo` writes the full set to [LOOP_TXS.md](LOOP_TXS.md) and the timings to [LATENCY.md](LATENCY.md).

## Optional voice-over

If the video gets narration instead of captions only, about 300 words fit:

1. "This is an ajo, a rotating savings circle. Four people pay 100 each round and one of them takes the pot. Usually a person collects the money. Here, nobody does."
2. "Ada and Bola save on Base, Chidi and Dayo on Unichain. Each locks 300 as collateral. Their joins land on Lasna, where a Reactive contract keeps the roster."
3. "When the last member joins, the contract calls both vaults to start the circle, and switches on its own clock."
4. "Round one: as soon as the last payment lands, Lasna sees it and both vaults pay Ada, about two seconds later. No keeper, no bot."
5. "Round two: Dayo doesn't pay. When the deadline and grace pass, the clock wakes the collector. It takes Dayo's share from collateral, so Bola still gets a full pot, and flags Dayo on both chains."
6. "The last two rounds pay out the same way, collateral comes back, and the clock switches itself off."
7. "Dayo tries another circle that shares the reputation record, and is refused. A new member, Efe, gets in."
8. "Every step is on-chain. The addresses and transactions are on the page and in the repo."

## Reproducing the recording

```bash
cd scripts
npm run demo -- prepare clean     # mint and approve ahead of time, so the recording only shows the circle
npm run record -- --test          # 20 s dry run: dashboard sections + one Lasna and one Base explorer page
npm run record                    # the real run (one time: circle 3 can only run once)
npm run video                     # docs/video/raw-demo.webm + steps.json -> docs/video/ajochain-demo.mp4
```

Before recording, make sure every vault has ETH for callback fees and AjoReactive has lREACT: the demo runner checks both and refuses to start if either is low.

Fallback without automation: open the dashboard on `?circle=3` full screen, start a screen recorder, run `npm run demo -- clean --skip dayo:1` in a second window, and follow the shot list above. Cut the deadline wait to keep the video under 3 minutes.
