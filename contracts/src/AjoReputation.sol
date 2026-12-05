// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

/// @title AjoReputation
/// @notice Per-chain record of missed contributions, shared by every AjoCircle vault on the chain.
///         Vaults flag defaulters when a round settles and refuse joins from anyone with a record.
contract AjoReputation {
    error NotOwner();
    error NotWriter(address caller);

    /// @notice A vault was allowed to flag defaulters.
    event WriterAdded(address indexed vault);

    /// @notice `member` missed a contribution in a circle run by `vault`.
    event Flagged(address indexed member, address indexed vault, uint256 newCount);

    /// @notice Deployer; the only account that can add writers.
    address public immutable owner;

    /// @notice Vaults allowed to call `flag`.
    mapping(address vault => bool) public isWriter;

    /// @notice Number of missed contributions recorded for each member.
    mapping(address member => uint256) public defaults;

    constructor() {
        owner = msg.sender;
    }

    /// @notice Allows `vault` to flag defaulters.
    function addWriter(address vault) external {
        if (msg.sender != owner) revert NotOwner();
        isWriter[vault] = true;
        emit WriterAdded(vault);
    }

    /// @notice Records one missed contribution for `member`. Writers only.
    function flag(address member) external {
        if (!isWriter[msg.sender]) revert NotWriter(msg.sender);
        uint256 count = ++defaults[member];
        emit Flagged(member, msg.sender, count);
    }
}
