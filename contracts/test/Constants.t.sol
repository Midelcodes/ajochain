// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import {AjoTestBase} from "./utils/AjoTestBase.sol";
import {AjoCircle} from "../src/AjoCircle.sol";
import {IAjoEvents} from "../src/interfaces/IAjoEvents.sol";

/// @notice The collector and the vaults must agree on topic0s and callback selectors, or nothing is delivered.
contract ConstantsTest is AjoTestBase {
    function test_topic0ConstantsMatchVaultEvents() public view {
        assertEq(bytes32(reactive.MEMBER_JOINED_TOPIC0()), IAjoEvents.MemberJoined.selector);
        assertEq(bytes32(reactive.CONTRIBUTED_TOPIC0()), IAjoEvents.Contributed.selector);
    }

    function test_callbackSelectorsMatchVaultFunctions() public view {
        assertEq(reactive.ACTIVATE_SELECTOR(), AjoCircle.activate.selector);
        assertEq(reactive.SETTLE_SELECTOR(), AjoCircle.settleRound.selector);
    }

    function test_gasLimitsMatchSpec() public view {
        assertEq(reactive.ACTIVATE_GAS_LIMIT(), 1_000_000);
        assertEq(reactive.SETTLE_GAS_LIMIT(), 1_500_000);
    }

    function test_registerSubscribesBothTopicsOnBothVaults() public view {
        uint256 joined = reactive.MEMBER_JOINED_TOPIC0();
        uint256 contributed = reactive.CONTRIBUTED_TOPIC0();
        assertTrue(system.isSubscribed(address(reactive), BASE, address(baseVault), joined));
        assertTrue(system.isSubscribed(address(reactive), BASE, address(baseVault), contributed));
        assertTrue(system.isSubscribed(address(reactive), UNI, address(uniVault), joined));
        assertTrue(system.isSubscribed(address(reactive), UNI, address(uniVault), contributed));
        assertEq(reactive.circleAt(BASE, address(baseVault)), CIRCLE_ID);
        assertEq(reactive.circleAt(UNI, address(uniVault)), CIRCLE_ID);
    }

    function test_clockIsOffUntilActivation() public view {
        assertFalse(reactive.clockRunning());
        assertFalse(system.isSubscribed(address(reactive), LASNA, reactive.CRON_EMITTER(), reactive.CRON10_TOPIC0()));
    }
}
