// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

/// @title MockUSDC
/// @notice Testnet stand-in for USDC: 6 decimals and an open faucet.
contract MockUSDC is ERC20 {
    /// @notice Amount minted by each faucet call: 1,000 mUSDC.
    uint256 public constant FAUCET_AMOUNT = 1_000e6;

    constructor() ERC20("Mock USDC", "mUSDC") {}

    /// @inheritdoc ERC20
    function decimals() public pure override returns (uint8) {
        return 6;
    }

    /// @notice Mints 1,000 mUSDC to the caller. Anyone, any number of times.
    function faucet() external {
        _mint(msg.sender, FAUCET_AMOUNT);
    }
}
