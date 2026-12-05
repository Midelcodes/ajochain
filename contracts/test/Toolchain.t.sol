// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

// Phase 1 toolchain check: every dependency resolves and compiles. Replaced by real tests in Phase 2.
import {Test} from "forge-std/Test.sol";
import {AbstractReactive} from "@reactive/src/base/AbstractReactive.sol";
import {AbstractCallback} from "@reactive/src/base/AbstractCallback.sol";
import {IPayable} from "@reactive/src/interfaces/IPayable.sol";
import {ISystemContract} from "@reactive/src/interfaces/ISystemContract.sol";
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

contract ToolchainTest is Test {
    function test_toolchain() public pure {
        assertEq(type(ISystemContract).interfaceId, type(ISystemContract).interfaceId);
    }
}
