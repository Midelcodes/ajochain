// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

/// @title IAjoEvents
/// @notice The two origin events emitted by AjoCircle vaults and observed by AjoReactive on Lasna.
///         AjoReactive's topic0 constants are the keccak256 of these exact signatures.
interface IAjoEvents {
    /// @notice A member locked collateral in a vault.
    /// @dev topic1 = circleId, topic2 = member, data = chainId.
    event MemberJoined(uint256 indexed circleId, address indexed member, uint256 chainId);

    /// @notice A member paid a round's contribution into a vault.
    /// @dev topic1 = circleId, topic2 = round, topic3 = member, data = amount.
    event Contributed(uint256 indexed circleId, uint256 indexed round, address indexed member, uint256 amount);
}
