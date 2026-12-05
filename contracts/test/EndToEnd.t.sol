// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import {AjoTestBase} from "./utils/AjoTestBase.sol";
import {AjoCircle} from "../src/AjoCircle.sol";
import {IAjoReactive} from "../src/interfaces/IAjoReactive.sol";

/// @notice Whole circles, driven only by member transactions, relayed logs, CRON ticks and callbacks.
contract EndToEndTest is AjoTestBase {
    function test_fullCircle_everyonePays_twoChains() public {
        _joinAll();
        for (uint256 r; r < ROUNDS; ++r) {
            _payAllExcept(address(0));
        }

        address[4] memory all = [ada, bola, chidi, dayo];
        for (uint256 i; i < all.length; ++i) {
            // Each member received 200 on each chain once and got all collateral back.
            assertEq(_total(all[i]), START_BALANCE, "member ends where they started");
            assertEq(baseToken.balanceOf(all[i]) + uniToken.balanceOf(all[i]), START_BALANCE);
        }
        assertEq(uniToken.balanceOf(ada), 2 * CONTRIBUTION, "Ada's Unichain share of her pot");
        assertEq(baseToken.balanceOf(address(baseVault)), 0, "Base vault empty");
        assertEq(uniToken.balanceOf(address(uniVault)), 0, "Unichain vault empty");
        _assertCompleted();
        _assertCallbackGasWithinLimits();
    }

    function test_fullCircle_dayoDefaultsInRound1_thenRejectedFromCircle2() public {
        _joinAll();
        for (uint256 r; r < ROUNDS; ++r) {
            if (r == 1) {
                _payAllExcept(dayo);
                vm.warp(_deadline() + GRACE + 1);
                _tick();
            } else {
                _payAllExcept(address(0));
            }
        }

        // Round 1 pot stayed whole: Chidi's 100 plus 100 from Dayo's collateral on Unichain.
        assertEq(uniVault.potOf(1), 2 * CONTRIBUTION);
        assertEq(uniToken.balanceOf(bola), 2 * CONTRIBUTION);
        // Dayo paid one round with collateral: 200 of 300 refunded at the end, total unchanged.
        assertEq(uniVault.collateralOf(dayo), 0);
        assertEq(_total(dayo), START_BALANCE);
        assertEq(_total(ada), START_BALANCE);
        assertEq(_total(chidi), START_BALANCE);
        // Flagged on both chains by the same settleRound broadcast.
        assertEq(baseRep.defaults(dayo), 1);
        assertEq(uniRep.defaults(dayo), 1);
        assertEq(baseRep.defaults(ada), 0);
        _assertCompleted();
        _assertCallbackGasWithinLimits();

        // Circle 2 on Base shares Base's reputation contract: Dayo is refused, Ada is welcome.
        AjoCircle circle2 = _deployVault(BASE, baseToken, baseRep, 2, MEMBERS);
        _fund(dayo, baseToken, address(circle2));
        vm.prank(dayo);
        vm.expectRevert(abi.encodeWithSelector(AjoCircle.HasDefaults.selector, 1));
        circle2.join();

        vm.startPrank(ada);
        baseToken.approve(address(circle2), type(uint256).max);
        circle2.join();
        vm.stopPrank();
        assertTrue(circle2.hasJoined(ada));
    }

    function test_singleChainCircle_baseOnly() public {
        AjoCircle solo = _deployVault(BASE, baseToken, baseRep, 3, 2);
        vm.chainId(LASNA);
        reactive.registerCircle(3, [BASE, 0], [address(solo), address(0)], 2, ROUND_DURATION, GRACE, 2);
        uint256 callbacksBefore = system.callbackCount();

        vm.chainId(BASE);
        address[2] memory pair = [ada, bola];
        for (uint256 i; i < 2; ++i) {
            vm.startPrank(pair[i]);
            baseToken.approve(address(solo), type(uint256).max);
            solo.join();
            vm.stopPrank();
        }
        _sync();
        assertEq(system.callbackCount(), callbacksBefore + 1, "one activate, Base only");

        for (uint256 r; r < 2; ++r) {
            for (uint256 i; i < 2; ++i) {
                vm.prank(pair[i]);
                solo.contribute();
            }
            _sync();
        }

        assertEq(system.callbackCount(), callbacksBefore + 3, "activate + two settles, Base only");
        assertEq(uint256(solo.phase()), uint256(AjoCircle.Phase.Completed));
        assertEq(baseToken.balanceOf(address(solo)), 0);
        assertEq(baseToken.balanceOf(ada), START_BALANCE);
        assertEq(baseToken.balanceOf(bola), START_BALANCE);
    }

    function _assertCompleted() internal view {
        assertEq(uint256(baseVault.phase()), uint256(AjoCircle.Phase.Completed));
        assertEq(uint256(uniVault.phase()), uint256(AjoCircle.Phase.Completed));
        assertEq(uint256(reactive.getCircle(CIRCLE_ID).phase), uint256(IAjoReactive.Phase.Completed));
        assertFalse(reactive.clockRunning());
    }

    function _assertCallbackGasWithinLimits() internal {
        uint256 activateGas = maxGasUsed[AjoCircle.activate.selector];
        uint256 settleGas = maxGasUsed[AjoCircle.settleRound.selector];
        emit log_named_uint("max activate callback gas", activateGas);
        emit log_named_uint("max settleRound callback gas", settleGas);
        assertGt(activateGas, 0);
        assertGt(settleGas, 0);
        assertLt(activateGas, reactive.ACTIVATE_GAS_LIMIT(), "activate within 1M");
        assertLt(settleGas, reactive.SETTLE_GAS_LIMIT(), "settleRound within 1.5M");
    }
}
