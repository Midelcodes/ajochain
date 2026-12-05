// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import {AbstractPayer} from "@reactive/src/base/AbstractPayer.sol";
import {IReactive} from "@reactive/src/interfaces/IReactive.sol";
import {AjoTestBase} from "./utils/AjoTestBase.sol";
import {IAjoReactive} from "../src/interfaces/IAjoReactive.sol";

contract AjoReactiveTest is AjoTestBase {
    address internal attacker = makeAddr("attacker");

    // -------------------------------------------------------------- security

    function test_react_revertsUnlessSystem() public {
        IReactive.LogRecord memory r = _joinedLog(BASE, address(baseVault), ada);
        vm.chainId(LASNA);
        vm.prank(attacker);
        vm.expectRevert(abi.encodeWithSelector(AbstractPayer.NotAuthorized.selector, attacker, SYSTEM_ADDR));
        reactive.react(r);
    }

    function test_react_ignoresUnregisteredContract() public {
        _react(_joinedLog(BASE, attacker, ada));
        assertEq(reactive.homeChainOf(CIRCLE_ID, ada), 0);
        assertEq(system.callbackCount(), 0);
    }

    function test_react_ignoresRegisteredAddressOnWrongChain() public {
        _react(_joinedLog(UNI, address(baseVault), ada)); // baseVault is registered on Base only
        assertEq(reactive.homeChainOf(CIRCLE_ID, ada), 0);
    }

    function test_react_ignoresWrongCircleId() public {
        IReactive.LogRecord memory r = _joinedLog(BASE, address(baseVault), ada);
        r.topic1 = 99;
        _react(r);
        assertEq(reactive.homeChainOf(CIRCLE_ID, ada), 0);
    }

    function test_react_repeatedDeliveryIsHarmless() public {
        IReactive.LogRecord memory r = _joinedLog(BASE, address(baseVault), ada);
        _react(r);
        vm.expectEmit(address(reactive));
        emit IAjoReactive.LogIgnored(CIRCLE_ID, "DUPLICATE");
        _react(r);
        assertEq(reactive.getCircle(CIRCLE_ID).order.length, 1);
    }

    // ---------------------------------------------------------- registration

    function test_registerCircle_onlyOwner() public {
        vm.prank(attacker);
        vm.expectRevert(IAjoReactive.NotOwner.selector);
        reactive.registerCircle(2, [BASE, UNI], [address(1), address(2)], 4, 180, 20, 4);
    }

    function test_registerCircle_rejectsDuplicateAndBadConfig() public {
        vm.expectRevert(abi.encodeWithSelector(IAjoReactive.AlreadyRegistered.selector, CIRCLE_ID));
        reactive.registerCircle(CIRCLE_ID, [BASE, UNI], [address(1), address(2)], 4, 180, 20, 4);

        vm.expectRevert(IAjoReactive.InvalidConfig.selector);
        reactive.registerCircle(0, [BASE, UNI], [address(1), address(2)], 4, 180, 20, 4); // id 0

        vm.expectRevert(IAjoReactive.InvalidConfig.selector);
        reactive.registerCircle(2, [BASE, UNI], [address(1), address(2)], 4, 180, 20, 5); // rounds > members

        vm.expectRevert(IAjoReactive.InvalidConfig.selector);
        reactive.registerCircle(2, [BASE, BASE], [address(1), address(1)], 4, 180, 20, 4); // same vault twice
    }

    // ------------------------------------------------------------ activation

    function test_activation_requestsActivateOnBothChains() public {
        _join(ada);
        _join(bola);
        _join(chidi);
        assertEq(system.callbackCount(), 0);
        _join(dayo);

        assertEq(system.callbackCount(), 2);
        assertEq(system.callbackAt(0).chainId, BASE);
        assertEq(system.callbackAt(0).recipient, address(baseVault));
        assertEq(system.callbackAt(1).chainId, UNI);
        assertEq(system.callbackAt(1).recipient, address(uniVault));
        assertEq(system.callbackAt(0).gasLimit, reactive.ACTIVATE_GAS_LIMIT());

        address[] memory order = baseVault.members();
        assertEq(order[0], ada);
        assertEq(order[3], dayo);
        assertEq(uniVault.roundDeadline(), block.timestamp + ROUND_DURATION);
        assertTrue(baseVault.isLocalMember(ada) && uniVault.isLocalMember(dayo));
    }

    // ------------------------------------------------------------- the tally

    function test_payoutFiresOnLastContributionOnly() public {
        _joinAll();
        uint256 afterActivation = system.callbackCount();

        _pay(ada);
        _pay(bola);
        _pay(chidi);
        assertEq(system.callbackCount(), afterActivation, "no settle after 3 of 4");
        assertEq(baseVault.currentRound(), 0);

        _pay(dayo);
        assertEq(system.callbackCount(), afterActivation + 2, "settle on both chains after 4 of 4");
        assertEq(baseToken.balanceOf(ada), START_BALANCE - COLLATERAL - CONTRIBUTION + 2 * CONTRIBUTION);
        assertEq(uniToken.balanceOf(ada), 2 * CONTRIBUTION);
        assertEq(baseVault.currentRound(), 1);
        assertEq(uniVault.currentRound(), 1);
    }

    function test_contributionForWrongRoundIsIgnored() public {
        _joinAll();
        _react(_record(BASE, address(baseVault), reactive.CONTRIBUTED_TOPIC0(), CIRCLE_ID, 3, _addr(ada)));
        assertFalse(reactive.hasPaid(CIRCLE_ID, 0, ada));
        assertFalse(reactive.hasPaid(CIRCLE_ID, 3, ada));
    }

    function test_contributionFromNonHomeChainIsIgnored() public {
        _joinAll();
        _react(_record(UNI, address(uniVault), reactive.CONTRIBUTED_TOPIC0(), CIRCLE_ID, 0, _addr(ada)));
        assertFalse(reactive.hasPaid(CIRCLE_ID, 0, ada));
    }

    // ---------------------------------------------------- deadline and grace

    function test_tickDoesNothingUntilGraceHasPassed() public {
        _joinAll();
        _payAllExcept(dayo);
        uint256 before = system.callbackCount();

        vm.warp(_deadline() + GRACE);
        _tick();
        assertEq(system.callbackCount(), before);
        assertEq(reactive.getCircle(CIRCLE_ID).round, 0);
    }

    function test_tickAfterGraceSettlesWithDefaulters() public {
        _joinAll();
        _payAllExcept(dayo);

        vm.warp(_deadline() + GRACE + 1);
        _tick();

        assertEq(reactive.getCircle(CIRCLE_ID).round, 1);
        assertEq(uniVault.collateralOf(dayo), COLLATERAL - CONTRIBUTION);
        assertEq(baseRep.defaults(dayo), 1);
        assertEq(uniRep.defaults(dayo), 1);
        // The pot is whole: Ada receives 200 on each chain.
        assertEq(uniToken.balanceOf(ada), 2 * CONTRIBUTION);
    }

    function test_latePaymentInsideGraceIsCountedNotDefaulted() public {
        _joinAll();
        _payAllExcept(dayo);
        uint256 deadline = _deadline();

        // Dayo pays at the last accepted second; the log reaches Lasna 15 s later, inside the grace period.
        vm.warp(deadline);
        vm.chainId(UNI);
        vm.prank(dayo);
        uniVault.contribute();

        vm.warp(deadline + 15);
        _tick(); // a tick before the log arrives must not declare a default
        assertEq(reactive.getCircle(CIRCLE_ID).round, 0);
        _sync();

        assertTrue(reactive.hasPaid(CIRCLE_ID, 0, dayo));
        assertEq(reactive.getCircle(CIRCLE_ID).round, 1);
        assertEq(uniVault.collateralOf(dayo), COLLATERAL);
        assertEq(uniRep.defaults(dayo), 0);
    }

    // ----------------------------------------------------------------- clock

    function test_clockStartsOnActivationAndStopsAfterFinalRound() public {
        _joinAll();
        assertTrue(reactive.clockRunning());
        assertTrue(system.isSubscribed(address(reactive), LASNA, reactive.CRON_EMITTER(), reactive.CRON10_TOPIC0()));

        for (uint256 r; r < ROUNDS; ++r) {
            _payAllExcept(address(0));
        }
        assertEq(uint256(reactive.getCircle(CIRCLE_ID).phase), uint256(IAjoReactive.Phase.Completed));
        assertFalse(reactive.clockRunning());
        assertFalse(system.isSubscribed(address(reactive), LASNA, reactive.CRON_EMITTER(), reactive.CRON10_TOPIC0()));
    }

    function test_clockSubscribeFailureDoesNotBlockActivation() public {
        _join(ada);
        _join(bola);
        _join(chidi);
        system.setFailSubscriptions(true);

        _join(dayo);
        assertEq(uint256(reactive.getCircle(CIRCLE_ID).phase), uint256(IAjoReactive.Phase.Active));
        assertFalse(reactive.clockRunning());
        assertTrue(baseVault.isLocalMember(ada));

        // Owner fallback.
        system.setFailSubscriptions(false);
        reactive.resumeClock();
        assertTrue(reactive.clockRunning());
    }

    function test_pauseAndResumeClock_ownerOnlyAndStateChecked() public {
        vm.prank(attacker);
        vm.expectRevert(IAjoReactive.NotOwner.selector);
        reactive.resumeClock();

        vm.expectRevert(IAjoReactive.ClockNotRunning.selector);
        reactive.pauseClock();

        reactive.resumeClock();
        vm.expectRevert(IAjoReactive.ClockAlreadyRunning.selector);
        reactive.resumeClock();

        reactive.pauseClock();
        assertFalse(reactive.clockRunning());
    }

    // ------------------------------------------------------------- treasury

    function test_coverDebtAndWithdraw_ownerOnly() public {
        vm.startPrank(attacker);
        vm.expectRevert(IAjoReactive.NotOwner.selector);
        reactive.coverDebt();
        vm.expectRevert(IAjoReactive.NotOwner.selector);
        reactive.withdraw();
        vm.stopPrank();

        reactive.coverDebt(); // MockSystem reports zero debt
        uint256 before = address(this).balance;
        reactive.withdraw();
        assertEq(address(this).balance, before + 1 ether);
        assertEq(address(reactive).balance, 0);
    }

    // --------------------------------------------------------------- helpers

    function _joinedLog(uint256 chainId, address origin, address member)
        internal
        returns (IReactive.LogRecord memory)
    {
        return _record(chainId, origin, reactive.MEMBER_JOINED_TOPIC0(), CIRCLE_ID, _addr(member), 0);
    }
}
