# CLAUDE.md — AjoChain

This file is the binding spec for every phase of this project. Follow it exactly. If something here conflicts with the Reactive Omni library source, the library source wins: flag the conflict, don't work around it silently.

Context: Reactive Omni Buildathon on DoraHacks, track "Set It and Forget It". Deadline 2026-12-05 21:00 WAT.

## One line
The ajo collector you never have to trust: one rotating savings circle across Base Sepolia and Unichain Sepolia. A Reactive contract on Lasna counts every contribution on both chains, pays the pot the moment the last member pays, and covers late payers from their collateral. No keeper, no bot, no server.

## Why
Ajo / esusu / susu / chama / stokvel (a ROSCA): members pay a fixed amount every round and one member takes the whole pot each round, in turn. The weak point is the human collector, who holds the money and can vanish, pay late or play favourites. AjoChain replaces the collector with a reactive contract.

## Demo circle (defaults, all configurable)
- 4 members: Ada and Bola on Base Sepolia, Chidi and Dayo on Unichain Sepolia. Members use EOAs (same address on both chains).
- Token: MockUSDC (6 decimals, open faucet) deployed on each chain.
- Contribution 100 mUSDC per round. Collateral = (totalRounds - 1) × contribution = 300 mUSDC, locked at join. This fully collateralises early recipients (design point, write it up in the README).
- Round length 180 s. Grace 20 s. Payout order = order in which joins reach the collector.
- 4 rounds; every member receives the pot once.
- Each chain pays out only what it holds: the recipient of a round gets that round's Base pot on Base Sepolia and its Unichain pot on Unichain Sepolia (no bridging).
- Reputation demo: Dayo misses a round in circle 1 and is flagged on BOTH chains. A second vault (circleId 2) on Base Sepolia shares Base's AjoReputation, and Dayo's join there is rejected. Circle 2 does not need to be registered on Lasna. Dayo needs Base ETH + Base mUSDC for this.

## Contracts

### MockUSDC.sol (Base Sepolia and Unichain Sepolia)
ERC-20, 6 decimals, `faucet()` mints 1,000 mUSDC to `msg.sender`.

### AjoReputation.sol (one per chain: Base Sepolia and Unichain Sepolia)
Cross-circle default record shared by every vault on that chain.
- `owner`; `addWriter(address vault) onlyOwner`.
- `flag(address member)` only writers: `defaults[member]++`, emit `Flagged(member, vault, newCount)`.
- `defaults(address member)` view.

### AjoCircle.sol (deployed on Base Sepolia AND Unichain Sepolia; extends AbstractCallback)
Holds the contributions and collateral of members whose home chain is this chain.
- `constructor(IPayable callbackProxy, address reactive, IERC20 token, AjoReputation reputation, uint256 circleId, uint256 contribution, uint256 collateral, uint256 totalMembers) payable`, calling `AbstractCallback(callbackProxy, reactive)`. Keeps an ETH balance to pay callback fees. No roundDuration: every deadline comes from Lasna.
- `join()`: pulls collateral, records a local joiner, emits `MemberJoined(uint256 indexed circleId, address indexed member, uint256 chainId)`. Reverts if the circle is active or locally full, the caller already joined, or `reputation.defaults(caller) != 0`.
- `contribute()`: requires active circle, member in the order with this chain as home, not yet paid this round, `block.timestamp <= roundDeadline`. Pulls the contribution, emits `Contributed(uint256 indexed circleId, uint256 indexed round, address indexed member, uint256 amount)`.
- `activate(address rvm, address[] calldata order, uint256[] calldata homeChainIds, uint256 firstDeadline)`: callback only. Stores the global payout order, sets round 0 and its deadline, emits `CircleActivated`. Refunds collateral to every local joiner who is not in `order` with `homeChainIds[i] == block.chainid` (late 5th joiner, or someone who joined on both chains), emitting `JoinRefunded`.
- `settleRound(address rvm, uint256 round, address recipient, address[] calldata defaulters, uint256 nextDeadline, bool isFinal)`: callback only.
  - `round < currentRound`: ignore (idempotent). `round > currentRound`: revert, so a missed callback shows on-chain.
  - For each defaulter who is a LOCAL member and has NOT contributed locally this round: move `min(contribution, remainingCollateral)` into this round's pot and emit `DefaultCovered`.
  - For every defaulter, local or not: `reputation.flag(defaulter)` and emit `DefaulterFlagged` (cross-chain reputation: both vaults receive the same list).
  - Transfer this chain's pot for the round to `recipient` and emit `PotPaid(circleId, round, recipient, amount, block.chainid)`.
  - Advance the round and set `deadline = nextDeadline`.
  - If `isFinal`: refund every local member whatever collateral they still have, emit `CircleCompleted`.
- Views: `getState()`, `members`, `hasContributed(round, member)`, `potOf(round)`, `collateralOf(member)`.
- Every callback function is guarded with `onlyServiceProvider onlyCallbackSender(rvm)`. Use SafeERC20, ReentrancyGuard, custom errors, checks-effects-interactions.

### AjoReactive.sol (Reactive Lasna; extends AbstractReactive from reactive-lib-omni)
The collector, and the single source of truth for roster, tally and clock.
- `constructor() payable`: stores owner.
- `registerCircle(uint256 circleId, uint256[2] chainIds, address[2] circles, uint256 totalMembers, uint256 roundDuration, uint256 graceSeconds, uint256 totalRounds) onlyOwner`: stores config; `SYSTEM.subscribe(chainId, circle, MEMBER_JOINED_TOPIC0, REACTIVE_IGNORE, REACTIVE_IGNORE, REACTIVE_IGNORE)` and the same for `CONTRIBUTED_TOPIC0`, for both chains.
- Clock: subscribe to CRON10 from `react()` when a circle activates and unsubscribe when the last live circle completes, both wrapped in try/catch. Owner `pauseClock()` / `resumeClock()` stay as a fallback. If subscribing inside `react()` does not work on Lasna, fall back to subscribing in `registerCircle`.
- `react(LogRecord calldata log) external onlySystem`:
  - **MemberJoined**: record member and home chain (dedupe by address). When count == totalMembers: order = join order, `firstDeadline = block.timestamp + roundDuration`, request `activate(order, homeChainIds, firstDeadline)` on BOTH circles, start the clock.
  - **Contributed**: ignore unless `log.chainId` and `log.contractAddress` match the registered circle and `topic2 == current round`; mark paid. When all members have paid, settle.
  - **Cron tick**: for each live circle, if `block.timestamp > deadline + grace` and the round is unsettled, defaulters = unpaid members, settle. Return early when nothing is due.
  - **settle**: emit `RoundSettled` on Lasna, request `settleRound()` on BOTH circles with the same `(round, recipient = order[round], defaulters, nextDeadline = block.timestamp + roundDuration, isFinal)`, advance the round. Stop the clock after the final round if no circle is live.
- Callback gas limits: `activate` 1,000,000; `settleRound` 1,500,000.
- Owner helpers: `coverDebt()` (calls `_coverDebt()`), `withdraw()`, `pauseClock()` / `resumeClock()`.
- Emit events on Lasna for every decision (`MemberRecorded`, `ContributionCounted`, `RoundSettled`, `CallbackRequested`) so the dashboard and judges can follow the loop.

### Deploy order (forced by the constructor arguments)
1. `AjoReactive` on Lasna (with lREACT value).
2. Per destination chain: `MockUSDC`, `AjoReputation`, `AjoCircle` (with ETH value, passing the AjoReactive address as `reactive`), then `reputation.addWriter(circle)`.
3. `registerCircle(...)` on Lasna with both circle addresses.
4. Reputation demo: `AjoCircle` circleId 2 on Base with the same reputation contract, `addWriter`.

Build order: contracts support 2 chains from the start (same AjoCircle deployed twice), but prove the full loop on Base Sepolia first, then deploy the Unichain vault, then polish the dashboard last.

## Verified Reactive Omni facts (never use the legacy reactive-lib API)
- Library: `forge install Reactive-Network/reactive-lib-omni`. Remapping `@reactive/src/=lib/reactive-lib-omni/src/`. `pragma ^0.8.29`.
- Reactive side: inherit `AbstractReactive`. `SYSTEM = 0x8888888888888888888888888888888888888888`. `REACTIVE_IGNORE` comes from the library. Signature: `function react(LogRecord calldata log_) external onlySystem`. There is NO vm flag, NO vmOnly, NO dual deployment: Omni removed the ReactVM.
- `LogRecord` fields: chainId, contractAddress, topic0, topic1, topic2, topic3, data, blockNumber, opCode, blockHash, txHash, logIndex.
- Callbacks: `SYSTEM.requestCallbackV_1_0(ISystemContract.CallbackConfiguration_V_1_0({chainId: ..., recipient: ..., gasLimit: ..., payload: ...}))`. Do NOT emit the deprecated `Callback` event.
- The payload's first parameter must be an address placeholder, e.g. `abi.encodeWithSignature("settleRound(address,uint256,address,address[],uint256,bool)", address(0), ...)`. Reactive Network overwrites it with the reactive contract's address.
- Destination side: `AbstractCallback(IPayable callbackProxy_, address callbackSender_)`; `_CALLBACK_SENDER` = the reactive contract. `onlyServiceProvider`: `msg.sender == callback proxy`. `onlyCallbackSender(x)`: `x == _CALLBACK_SENDER`, where x is the first callback argument. Reference: `pong(address reactive_, address ping_) external onlyServiceProvider onlyCallbackSender(reactive_)` in `src/micro-demos/CallbackRecipient.sol`.
- Callback contracts pay callback fees from their own ETH balance (the proxy calls `pay()`), so deploy them with value and keep them funded. Reactive contracts pay in lREACT from their own balance, so deploy with value.
- Cron: events come from `0x0000000000000000000000000000000000fffFfF`. Subscribe with `SYSTEM.subscribe(block.chainid, 0x0000000000000000000000000000000000fffFfF, CRON_TOPIC0, REACTIVE_IGNORE, REACTIVE_IGNORE, REACTIVE_IGNORE)`.
  - CRON10 topic0 = `0x04463f7c1651e6b9774d7f85c85bb94654e3c46ca79b0c16fb16d4183307b687` (about 10 s).
  - CRON100 topic0 = `0xb49937fb8970e19fd46d48f7e3fb00d659deac0347f79cd7cb542f0fc1503c70` (about 2 min).
- Networks:
  - Reactive Lasna: chain `5318007`, RPC `https://lasna-rpc.rnk.dev/` (alt `https://lasna-omni-rpc.rnk.dev`, which did not resolve in DNS on 2026-12-05), explorer `https://lasna.reactscan.net` (alt `https://lasna-omni.reactscan.net`), currency lREACT.
  - Base Sepolia: chain `84532`, callback proxy `0x476F44b11F5C942c58f4c8E3d0300E5710743585`. Blocks every 200 ms: use timestamps, never block counts, for timers and deadlines.
  - Unichain Sepolia: chain `1301`, callback proxy `0x775c9B990ADe401060B78D0e98684eEf8d2466C1`.
  - Proxies taken from https://dev.reactive.network/origins-and-destinations. Before deploying, confirm with `cast code` that each has code.
- lREACT faucet: send Base Sepolia ETH to `0x2afaFD298b23b62760711756088F75B7409f5967` or call `request(address)` on it with value. 1 ETH = 100 lREACT. Max 5 ETH per transaction.
- Reference code: github.com/Reactive-Network/reactive-smart-contract-demos, branch `omni`, folder `src/micro-demos` (CallbackSender.sol, CallbackRecipient.sol, Cron.sol).

## Operations
- The demo runner checks every vault's ETH balance (callback fees) and the reactive contract's lREACT balance/debt before each step, and refuses to continue if either is too low. Keep every vault funded.

## Judging (build for these)
- **Execution**: reactive transactions and the callbacks they trigger must be visible on-chain (entries without them are not scored).
- **Integration**: the reactive contract does real work.
- **Usefulness**: solves a real problem.
- **Craft**: readable code, working demo, docs someone else can follow.

Submission needs: public repo, deployed addresses, tx hashes for the full loop (origin event -> Lasna reactive tx -> callback), demo video under 3 minutes.

## Rules
- Everything written fresh today. No code copied from other ajo projects.
- Foundry for contracts. TypeScript + viem for scripts. Vite + React + wagmi for the dashboard.
- Secrets only in `.env` (gitignored). Never print private keys.
- Small, readable contracts with NatSpec. No features outside this spec without asking.
- After each phase, report: files changed, commands run, what is verified, what is next.

## Repo layout
```
contracts/   Foundry: src/, test/, script/
scripts/     TypeScript: funding, deploy helpers, demo runner, latency
web/         dashboard (Vite + React + wagmi)
docs/        ADDRESSES.md, LOOP_TXS.md, LATENCY.md, DEMO_SCRIPT.md, SUBMISSION.md
README.md
CLAUDE.md
```
