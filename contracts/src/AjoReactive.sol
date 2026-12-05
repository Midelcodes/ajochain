// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import {AbstractReactive} from "@reactive/src/base/AbstractReactive.sol";
import {ISystemContract} from "@reactive/src/interfaces/ISystemContract.sol";
import {IAjoReactive} from "./interfaces/IAjoReactive.sol";

/// @title AjoReactive
/// @notice The collector of an ajo circle, running on Reactive Lasna. It watches AjoCircle vaults on up to two
///         chains, keeps the roster, the payment tally and the clock, and tells every vault when to start and when
///         to settle each round. No keeper, bot or server is involved: events and CRON ticks drive `react()`.
contract AjoReactive is IAjoReactive, AbstractReactive {
    /// @notice topic0 of `IAjoEvents.MemberJoined`.
    uint256 public constant MEMBER_JOINED_TOPIC0 = uint256(keccak256("MemberJoined(uint256,address,uint256)"));
    /// @notice topic0 of `IAjoEvents.Contributed`.
    uint256 public constant CONTRIBUTED_TOPIC0 = uint256(keccak256("Contributed(uint256,uint256,address,uint256)"));
    /// @notice Emitter of Reactive Network CRON events.
    address public constant CRON_EMITTER = 0x0000000000000000000000000000000000fffFfF;
    /// @notice topic0 of the CRON event fired about every 10 seconds.
    uint256 public constant CRON10_TOPIC0 = 0x04463f7c1651e6b9774d7f85c85bb94654e3c46ca79b0c16fb16d4183307b687;

    string internal constant ACTIVATE_SIG = "activate(address,address[],uint256[],uint256)";
    string internal constant SETTLE_SIG = "settleRound(address,uint256,address,address[],uint256,bool)";
    /// @notice Selector of `AjoCircle.activate`.
    bytes4 public constant ACTIVATE_SELECTOR = bytes4(keccak256(bytes(ACTIVATE_SIG)));
    /// @notice Selector of `AjoCircle.settleRound`.
    bytes4 public constant SETTLE_SELECTOR = bytes4(keccak256(bytes(SETTLE_SIG)));
    /// @notice Gas limit of the `activate` callback.
    uint64 public constant ACTIVATE_GAS_LIMIT = 1_000_000;
    /// @notice Gas limit of the `settleRound` callback.
    uint64 public constant SETTLE_GAS_LIMIT = 1_500_000;

    uint256 internal constant SLOTS = 2;
    uint256 internal constant MIN_MEMBERS = 2;

    /// @notice Deployer; registers circles and manages funds and the clock.
    address public immutable owner;

    mapping(uint256 => Circle) internal _circles;
    uint256[] internal _circleIds;

    /// @notice chainId => vault address => circleId (0 = unknown origin). Only these origins are accepted.
    mapping(uint256 => mapping(address => uint256)) public circleAt;
    /// @notice circleId => member => home chain id (0 = not a member).
    mapping(uint256 => mapping(address => uint256)) public homeChainOf;
    /// @notice circleId => round => member => contribution counted.
    mapping(uint256 => mapping(uint256 => mapping(address => bool))) public hasPaid;
    /// @notice keccak256(chainId, txHash, logIndex) => already processed.
    mapping(bytes32 => bool) public seenLog;
    /// @notice Number of circles currently in the Active phase.
    uint256 public liveCircles;
    /// @notice Whether this contract is subscribed to CRON10.
    bool public clockRunning;

    modifier onlyOwner() {
        if (msg.sender != owner) revert NotOwner();
        _;
    }

    /// @dev Deploy with lREACT value: reactive transactions and callbacks are paid from this balance.
    constructor() payable {
        owner = msg.sender;
    }

    // ------------------------------------------------------------------ owner

    /// @notice Registers a circle and subscribes to its vaults' `MemberJoined` and `Contributed` events.
    /// @param chainIds Chain of each vault. `circles[1] == address(0)` makes a single-chain circle.
    /// @param circles AjoCircle vault addresses.
    /// @param graceSeconds Extra time after a deadline before unpaid members are declared defaulters.
    /// @param totalRounds Rounds to run; at most one pot per member.
    function registerCircle(
        uint256 circleId,
        uint256[2] calldata chainIds,
        address[2] calldata circles,
        uint256 totalMembers,
        uint256 roundDuration,
        uint256 graceSeconds,
        uint256 totalRounds
    ) external onlyOwner {
        if (_circles[circleId].phase != Phase.None) revert AlreadyRegistered(circleId);
        bool validSlot1 = circles[1] == address(0)
            || (chainIds[1] != 0 && !(chainIds[1] == chainIds[0] && circles[1] == circles[0]));
        if (
            circleId == 0 || circles[0] == address(0) || chainIds[0] == 0 || !validSlot1
                || totalMembers < MIN_MEMBERS || totalRounds == 0 || totalRounds > totalMembers || roundDuration == 0
        ) revert InvalidConfig();

        Circle storage c = _circles[circleId];
        c.chainIds = chainIds;
        c.circles = circles;
        c.totalMembers = totalMembers;
        c.roundDuration = roundDuration;
        c.graceSeconds = graceSeconds;
        c.totalRounds = totalRounds;
        c.phase = Phase.Joining;
        _circleIds.push(circleId);

        for (uint256 i; i < SLOTS; ++i) {
            if (circles[i] == address(0)) continue;
            circleAt[chainIds[i]][circles[i]] = circleId;
            SYSTEM.subscribe(chainIds[i], circles[i], MEMBER_JOINED_TOPIC0, REACTIVE_IGNORE, REACTIVE_IGNORE, REACTIVE_IGNORE);
            SYSTEM.subscribe(chainIds[i], circles[i], CONTRIBUTED_TOPIC0, REACTIVE_IGNORE, REACTIVE_IGNORE, REACTIVE_IGNORE);
        }
        emit CircleRegistered(circleId, chainIds, circles);
    }

    /// @notice Fallback: stops CRON10 ticks (e.g. if the automatic unsubscribe failed).
    function pauseClock() external onlyOwner {
        if (!clockRunning) revert ClockNotRunning();
        SYSTEM.unsubscribe(block.chainid, CRON_EMITTER, CRON10_TOPIC0, REACTIVE_IGNORE, REACTIVE_IGNORE, REACTIVE_IGNORE);
        clockRunning = false;
        emit ClockStopped();
    }

    /// @notice Fallback: starts CRON10 ticks (e.g. if subscribing from `react()` failed).
    function resumeClock() external onlyOwner {
        if (clockRunning) revert ClockAlreadyRunning();
        SYSTEM.subscribe(block.chainid, CRON_EMITTER, CRON10_TOPIC0, REACTIVE_IGNORE, REACTIVE_IGNORE, REACTIVE_IGNORE);
        clockRunning = true;
        emit ClockStarted();
    }

    /// @notice Pays outstanding debt to the system contract from this contract's lREACT balance.
    function coverDebt() external onlyOwner {
        _coverDebt();
    }

    /// @notice Sends this contract's whole lREACT balance to the owner.
    function withdraw() external onlyOwner {
        _pay(payable(owner), address(this).balance);
    }

    // ---------------------------------------------------------------- reactive

    /// @notice Entry point for subscribed events, called by the Reactive system contract.
    /// @dev CRON ticks settle overdue rounds. Vault events are accepted only from registered (chainId, vault)
    ///      origins and processed once per (chainId, txHash, logIndex).
    function react(LogRecord calldata log_) external onlySystem {
        if (log_.contractAddress == CRON_EMITTER && log_.topic0 == CRON10_TOPIC0) {
            _onTick();
            return;
        }
        uint256 id = circleAt[log_.chainId][log_.contractAddress];
        if (id == 0) return;

        bytes32 key = keccak256(abi.encode(log_.chainId, log_.txHash, log_.logIndex));
        if (seenLog[key]) { emit LogIgnored(id, "DUPLICATE"); return; }
        seenLog[key] = true;
        if (log_.topic1 != id) { emit LogIgnored(id, "WRONG_CIRCLE"); return; }

        if (log_.topic0 == MEMBER_JOINED_TOPIC0) {
            _onJoin(id, address(uint160(log_.topic2)), log_.chainId);
        } else if (log_.topic0 == CONTRIBUTED_TOPIC0) {
            _onContribution(id, log_.topic2, address(uint160(log_.topic3)), log_.chainId);
        }
    }

    // ------------------------------------------------------------------ views

    /// @notice Full config and live state of a circle.
    function getCircle(uint256 circleId) external view returns (Circle memory) {
        return _circles[circleId];
    }

    /// @notice All registered circle ids.
    function circleIds() external view returns (uint256[] memory) {
        return _circleIds;
    }

    // --------------------------------------------------------------- internal

    function _onJoin(uint256 id, address member, uint256 chainId) internal {
        Circle storage c = _circles[id];
        if (c.phase != Phase.Joining) { emit LogIgnored(id, "NOT_JOINING"); return; }
        if (homeChainOf[id][member] != 0) { emit LogIgnored(id, "ALREADY_MEMBER"); return; }

        homeChainOf[id][member] = chainId;
        c.order.push(member);
        c.homeChainIds.push(chainId);
        emit MemberRecorded(id, member, chainId, c.order.length);

        if (c.order.length == c.totalMembers) _activate(id, c);
    }

    function _activate(uint256 id, Circle storage c) internal {
        c.phase = Phase.Active;
        c.deadline = block.timestamp + c.roundDuration;
        ++liveCircles;
        emit CircleActivated(id, c.order, c.homeChainIds, c.deadline);

        bytes memory payload =
            abi.encodeWithSignature(ACTIVATE_SIG, address(0), c.order, c.homeChainIds, c.deadline);
        _broadcast(c, payload, ACTIVATE_SELECTOR, ACTIVATE_GAS_LIMIT);
        _startClock();
    }

    function _onContribution(uint256 id, uint256 round, address member, uint256 chainId) internal {
        Circle storage c = _circles[id];
        if (c.phase != Phase.Active || round != c.round) { emit LogIgnored(id, "WRONG_ROUND"); return; }
        if (homeChainOf[id][member] != chainId) { emit LogIgnored(id, "NOT_MEMBER_HERE"); return; }
        if (hasPaid[id][round][member]) { emit LogIgnored(id, "ALREADY_COUNTED"); return; }

        hasPaid[id][round][member] = true;
        uint256 paid = ++c.paidCount;
        emit ContributionCounted(id, round, member, chainId, paid, c.totalMembers);

        if (paid == c.totalMembers) _settle(id, c, new address[](0), SettleReason.ALL_PAID);
    }

    /// @dev Settles every live circle whose deadline + grace has passed. Does nothing when none is due.
    function _onTick() internal {
        for (uint256 i; i < _circleIds.length; ++i) {
            uint256 id = _circleIds[i];
            Circle storage c = _circles[id];
            // forge-lint: disable-next-line(block-timestamp)
            if (c.phase != Phase.Active || block.timestamp <= c.deadline + c.graceSeconds) continue;
            _settle(id, c, _unpaid(id, c), SettleReason.DEADLINE);
        }
    }

    function _settle(uint256 id, Circle storage c, address[] memory defaulters, SettleReason reason) internal {
        uint256 round = c.round;
        address recipient = c.order[round];
        bool isFinal = round + 1 == c.totalRounds;
        uint256 nextDeadline = block.timestamp + c.roundDuration;

        c.round = round + 1;
        c.paidCount = 0;
        c.deadline = nextDeadline;
        emit RoundSettled(id, round, recipient, defaulters, reason);

        bytes memory payload = abi.encodeWithSignature(
            SETTLE_SIG, address(0), round, recipient, defaulters, nextDeadline, isFinal
        );
        _broadcast(c, payload, SETTLE_SELECTOR, SETTLE_GAS_LIMIT);

        if (isFinal) {
            c.phase = Phase.Completed;
            --liveCircles;
            emit CircleCompleted(id);
            if (liveCircles == 0) _stopClock();
        }
    }

    function _unpaid(uint256 id, Circle storage c) internal view returns (address[] memory list) {
        list = new address[](c.totalMembers - c.paidCount);
        uint256 n;
        for (uint256 i; i < c.order.length; ++i) {
            if (!hasPaid[id][c.round][c.order[i]]) list[n++] = c.order[i];
        }
    }

    /// @dev Requests the same callback on every vault of the circle.
    function _broadcast(Circle storage c, bytes memory payload, bytes4 selector, uint64 gasLimit) internal {
        for (uint256 i; i < SLOTS; ++i) {
            if (c.circles[i] == address(0)) continue;
            SYSTEM.requestCallbackV_1_0(
                ISystemContract.CallbackConfiguration_V_1_0({
                    chainId: c.chainIds[i], recipient: c.circles[i], gasLimit: gasLimit, payload: payload
                })
            );
            emit CallbackRequested(c.chainIds[i], c.circles[i], selector);
        }
    }

    function _startClock() internal {
        if (clockRunning) return;
        try SYSTEM.subscribe(block.chainid, CRON_EMITTER, CRON10_TOPIC0, REACTIVE_IGNORE, REACTIVE_IGNORE, REACTIVE_IGNORE) {
            clockRunning = true;
            emit ClockStarted();
        } catch {
            emit ClockToggleFailed(true);
        }
    }

    function _stopClock() internal {
        if (!clockRunning) return;
        try SYSTEM.unsubscribe(block.chainid, CRON_EMITTER, CRON10_TOPIC0, REACTIVE_IGNORE, REACTIVE_IGNORE, REACTIVE_IGNORE) {
            clockRunning = false;
            emit ClockStopped();
        } catch {
            emit ClockToggleFailed(false);
        }
    }
}
