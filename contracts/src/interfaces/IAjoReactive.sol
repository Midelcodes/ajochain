// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

/// @title IAjoReactive
/// @notice Types, events and errors of the AjoReactive collector on Reactive Lasna.
interface IAjoReactive {
    enum Phase {
        None,
        Joining,
        Active,
        Completed
    }

    enum SettleReason {
        ALL_PAID,
        DEADLINE
    }

    /// @notice Config and live state of one circle. Slot 1 may be empty (single-chain circle).
    struct Circle {
        uint256[2] chainIds;
        address[2] circles;
        uint256 totalMembers;
        uint256 roundDuration;
        uint256 graceSeconds;
        uint256 totalRounds;
        Phase phase;
        uint256 round;
        uint256 deadline;
        uint256 paidCount;
        address[] order;
        uint256[] homeChainIds;
    }

    error NotOwner();
    error InvalidConfig();
    error AlreadyRegistered(uint256 circleId);
    error ClockAlreadyRunning();
    error ClockNotRunning();

    /// @notice A circle was registered and its vault events subscribed.
    event CircleRegistered(uint256 indexed circleId, uint256[2] chainIds, address[2] circles);
    /// @notice A join was accepted; `count` is the member's 1-based payout position.
    event MemberRecorded(uint256 indexed circleId, address indexed member, uint256 chainId, uint256 count);
    /// @notice The roster filled up; `activate` was requested on every vault.
    event CircleActivated(uint256 indexed circleId, address[] order, uint256[] homeChainIds, uint256 firstDeadline);
    /// @notice A contribution was counted for the current round.
    event ContributionCounted(
        uint256 indexed circleId,
        uint256 indexed round,
        address indexed member,
        uint256 chainId,
        uint256 paidCount,
        uint256 totalMembers
    );
    /// @notice A round closed, because everyone paid or because deadline + grace passed.
    event RoundSettled(
        uint256 indexed circleId,
        uint256 indexed round,
        address indexed recipient,
        address[] defaulters,
        SettleReason reason
    );
    /// @notice The final round was settled.
    event CircleCompleted(uint256 indexed circleId);
    /// @notice A callback was requested from the system contract.
    event CallbackRequested(uint256 indexed chainId, address indexed target, bytes4 indexed selector);
    /// @notice A vault event from a registered origin was deliberately not acted on.
    event LogIgnored(uint256 indexed circleId, bytes32 reason);
    /// @notice Subscribed to CRON10.
    event ClockStarted();
    /// @notice Unsubscribed from CRON10.
    event ClockStopped();
    /// @notice Subscribing (`subscribing = true`) or unsubscribing from CRON10 inside `react()` failed.
    event ClockToggleFailed(bool subscribing);
}
