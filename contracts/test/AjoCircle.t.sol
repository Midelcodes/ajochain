// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IPayable} from "@reactive/src/interfaces/IPayable.sol";
import {AbstractPayer} from "@reactive/src/base/AbstractPayer.sol";
import {AbstractCallback} from "@reactive/src/base/AbstractCallback.sol";
import {AjoTestBase} from "./utils/AjoTestBase.sol";
import {AjoCircle} from "../src/AjoCircle.sol";
import {AjoReputation} from "../src/AjoReputation.sol";
import {IAjoEvents} from "../src/interfaces/IAjoEvents.sol";

contract AjoCircleTest is AjoTestBase {
    address internal attacker = makeAddr("attacker");

    // -------------------------------------------------------------- security

    function test_activate_revertsFromNonProxy() public {
        vm.chainId(BASE);
        vm.prank(attacker);
        vm.expectRevert(abi.encodeWithSelector(AbstractPayer.NotAuthorized.selector, attacker, baseProxy));
        baseVault.activate(address(reactive), new address[](0), new uint256[](0), block.timestamp);
    }

    function test_activate_revertsFromProxyWithWrongRvm() public {
        vm.chainId(BASE);
        vm.prank(baseProxy);
        vm.expectRevert(
            abi.encodeWithSelector(AbstractCallback.CallbackNotAuthorized.selector, attacker, address(reactive))
        );
        baseVault.activate(attacker, new address[](0), new uint256[](0), block.timestamp);
    }

    function test_settleRound_revertsFromNonProxy() public {
        vm.chainId(BASE);
        vm.prank(attacker);
        vm.expectRevert(abi.encodeWithSelector(AbstractPayer.NotAuthorized.selector, attacker, baseProxy));
        baseVault.settleRound(address(reactive), 0, attacker, new address[](0), block.timestamp, false);
    }

    function test_settleRound_revertsFromProxyWithWrongRvm() public {
        vm.chainId(BASE);
        vm.prank(baseProxy);
        vm.expectRevert(
            abi.encodeWithSelector(AbstractCallback.CallbackNotAuthorized.selector, attacker, address(reactive))
        );
        baseVault.settleRound(attacker, 0, attacker, new address[](0), block.timestamp, false);
    }

    // ------------------------------------------------------------------ join

    function test_join_locksCollateralAndEmits() public {
        vm.chainId(BASE);
        vm.expectEmit(address(baseVault));
        emit IAjoEvents.MemberJoined(CIRCLE_ID, ada, BASE);
        vm.prank(ada);
        baseVault.join();

        assertEq(baseVault.collateralOf(ada), COLLATERAL);
        assertEq(baseToken.balanceOf(address(baseVault)), COLLATERAL);
        assertEq(baseToken.balanceOf(ada), START_BALANCE - COLLATERAL);
    }

    function test_join_revertsWhenAlreadyJoined() public {
        _join(ada);
        vm.chainId(BASE);
        vm.prank(ada);
        vm.expectRevert(AjoCircle.AlreadyJoined.selector);
        baseVault.join();
    }

    function test_join_revertsWhenLocallyFull() public {
        for (uint256 i; i < MEMBERS; ++i) {
            address m = makeAddr(string(abi.encode("extra", i)));
            _fund(m, baseToken, address(baseVault));
            vm.prank(m);
            baseVault.join();
        }
        vm.prank(ada);
        vm.expectRevert(AjoCircle.CircleFull.selector);
        baseVault.join();
    }

    function test_join_revertsAfterActivation() public {
        _joinAll();
        address late = makeAddr("late");
        _fund(late, baseToken, address(baseVault));
        vm.chainId(BASE);
        vm.prank(late);
        vm.expectRevert(AjoCircle.NotJoining.selector);
        baseVault.join();
    }

    function test_join_revertsWithDefaultRecord() public {
        baseRep.addWriter(address(this));
        baseRep.flag(ada);
        vm.prank(ada);
        vm.expectRevert(abi.encodeWithSelector(AjoCircle.HasDefaults.selector, 1));
        baseVault.join();
    }

    // ------------------------------------------------------------ contribute

    function test_contribute_revertsBeforeActivation() public {
        _join(ada);
        vm.prank(ada);
        vm.expectRevert(AjoCircle.NotActive.selector);
        baseVault.contribute();
    }

    function test_contribute_revertsForNonLocalMember() public {
        _joinAll();
        address stranger = makeAddr("stranger");
        _fund(stranger, baseToken, address(baseVault));
        vm.chainId(BASE);
        vm.prank(stranger);
        vm.expectRevert(AjoCircle.NotMember.selector);
        baseVault.contribute();
    }

    function test_contribute_revertsOnSecondPayment() public {
        _joinAll();
        _pay(ada);
        vm.chainId(BASE);
        vm.prank(ada);
        vm.expectRevert(AjoCircle.AlreadyContributed.selector);
        baseVault.contribute();
    }

    function test_contribute_revertsAfterDeadline() public {
        _joinAll();
        uint256 deadline = baseVault.roundDeadline();
        vm.warp(deadline + 1);
        vm.chainId(BASE);
        vm.prank(ada);
        vm.expectRevert(abi.encodeWithSelector(AjoCircle.DeadlinePassed.selector, deadline));
        baseVault.contribute();
    }

    // -------------------------------------------------------------- activate

    function test_activate_refundsJoinerWhoArrivedAfterRosterFilled() public {
        _join(ada);
        _join(bola);
        _join(chidi);
        // Dayo's join fills the roster on Lasna; before the activate callback reaches Base, Eve joins there.
        vm.chainId(UNI);
        vm.prank(dayo);
        uniVault.join();
        _relayLogs();

        address eve = makeAddr("eve");
        _fund(eve, baseToken, address(baseVault));
        vm.chainId(BASE);
        vm.prank(eve);
        baseVault.join();

        _deliverCallbacks();
        _relayLogs(); // Eve's MemberJoined reaches Lasna after activation: ignored.

        assertFalse(baseVault.isLocalMember(eve));
        assertEq(baseVault.collateralOf(eve), 0);
        assertEq(baseToken.balanceOf(eve), START_BALANCE);
        assertEq(reactive.homeChainOf(CIRCLE_ID, eve), 0);
        assertEq(reactive.getCircle(CIRCLE_ID).order.length, MEMBERS);
    }

    function test_activate_refundsMemberWhoJoinedOnBothChains() public {
        _fund(dayo, baseToken, address(baseVault));
        _join(ada);
        _join(bola);
        _join(dayo); // home: Unichain (first join to reach Lasna)
        vm.chainId(BASE);
        vm.prank(dayo);
        baseVault.join(); // second join on Base: ignored by Lasna, refunded by the vault
        _sync();
        _join(chidi);

        assertTrue(uniVault.isLocalMember(dayo));
        assertFalse(baseVault.isLocalMember(dayo));
        assertEq(baseToken.balanceOf(dayo), START_BALANCE);
        assertEq(uniVault.collateralOf(dayo), COLLATERAL);
    }

    function test_activate_repeatIsIgnored() public {
        _joinAll();
        address[] memory bogus = new address[](1);
        bogus[0] = attacker;
        uint256[] memory homes = new uint256[](1);
        homes[0] = BASE;
        vm.chainId(BASE);
        vm.prank(baseProxy);
        baseVault.activate(address(reactive), bogus, homes, 1);

        assertEq(baseVault.members().length, MEMBERS);
        assertFalse(baseVault.isLocalMember(attacker));
        assertGt(baseVault.roundDeadline(), 1);
    }

    // ----------------------------------------------------------- settleRound

    function test_settleRound_repeatIsIgnored() public {
        _joinAll();
        _payAllExcept(address(0)); // round 0 settled, Ada paid
        uint256 adaBalance = baseToken.balanceOf(ada);

        vm.chainId(BASE);
        vm.expectEmit(address(baseVault));
        emit AjoCircle.RoundRepeatIgnored(CIRCLE_ID, 0);
        vm.prank(baseProxy);
        baseVault.settleRound(address(reactive), 0, ada, new address[](0), block.timestamp + 1, false);

        assertEq(baseToken.balanceOf(ada), adaBalance);
        assertEq(baseVault.currentRound(), 1);
    }

    function test_settleRound_revertsOnRoundAhead() public {
        _joinAll();
        vm.chainId(BASE);
        vm.prank(baseProxy);
        vm.expectRevert(abi.encodeWithSelector(AjoCircle.RoundAhead.selector, 2, 0));
        baseVault.settleRound(address(reactive), 2, ada, new address[](0), block.timestamp, false);
    }

    function test_settleRound_revertsBeforeActivation() public {
        vm.chainId(BASE);
        vm.prank(baseProxy);
        vm.expectRevert(AjoCircle.NotActive.selector);
        baseVault.settleRound(address(reactive), 0, ada, new address[](0), block.timestamp, false);
    }

    function test_settleRound_nonLocalDefaulterIsOnlyFlagged() public {
        _joinAll();
        address[] memory defaulters = new address[](1);
        defaulters[0] = dayo; // Unichain member
        vm.chainId(BASE);
        vm.prank(baseProxy);
        baseVault.settleRound(address(reactive), 0, ada, defaulters, block.timestamp + 1, false);

        assertEq(baseRep.defaults(dayo), 1);
        assertEq(baseVault.potOf(0), 0);
        assertEq(uniVault.collateralOf(dayo), COLLATERAL);
    }

    function test_settleRound_vaultDoubleChecksBeforeTakingCollateral() public {
        _joinAll();
        vm.chainId(BASE);
        vm.prank(ada);
        baseVault.contribute(); // not relayed: the collector thinks Ada has not paid
        address[] memory defaulters = new address[](1);
        defaulters[0] = ada;
        vm.prank(baseProxy);
        baseVault.settleRound(address(reactive), 0, ada, defaulters, block.timestamp + 1, false);

        assertEq(baseVault.collateralOf(ada), COLLATERAL);
        assertEq(baseVault.potOf(0), CONTRIBUTION);
    }

    function test_settleRound_takesAtMostRemainingCollateral() public {
        vm.chainId(BASE);
        AjoCircle vault = new AjoCircle(
            IPayable(payable(baseProxy)), address(reactive), IERC20(address(baseToken)), baseRep, 9, 100e6, 150e6, 2
        );
        baseRep.addWriter(address(vault));
        address x = makeAddr("x");
        address y = makeAddr("y");
        _fund(x, baseToken, address(vault));
        _fund(y, baseToken, address(vault));
        vm.prank(x);
        vault.join();
        vm.prank(y);
        vault.join();

        address[] memory order = new address[](2);
        (order[0], order[1]) = (x, y);
        uint256[] memory homes = new uint256[](2);
        (homes[0], homes[1]) = (BASE, BASE);
        address[] memory defaulters = new address[](1);
        defaulters[0] = y;

        vm.startPrank(baseProxy);
        vault.activate(address(reactive), order, homes, block.timestamp + 100);
        vault.settleRound(address(reactive), 0, x, defaulters, block.timestamp + 100, false);
        assertEq(vault.collateralOf(y), 50e6);
        vault.settleRound(address(reactive), 1, y, defaulters, block.timestamp + 100, true);
        vm.stopPrank();

        assertEq(vault.collateralOf(y), 0);
        assertEq(vault.potOf(1), 50e6);
    }

    function test_settleRound_reputationFailureDoesNotBlockPayout() public {
        vm.chainId(BASE);
        AjoReputation lockedRep = new AjoReputation(); // the vault is never added as a writer
        AjoCircle vault = new AjoCircle(
            IPayable(payable(baseProxy)), address(reactive), IERC20(address(baseToken)), lockedRep, 9, 100e6, 300e6, 2
        );
        _fund(ada, baseToken, address(vault));
        _fund(bola, baseToken, address(vault));
        vm.prank(ada);
        vault.join();
        vm.prank(bola);
        vault.join();

        address[] memory order = new address[](2);
        (order[0], order[1]) = (ada, bola);
        uint256[] memory homes = new uint256[](2);
        (homes[0], homes[1]) = (BASE, BASE);
        address[] memory defaulters = new address[](1);
        defaulters[0] = bola;

        vm.prank(baseProxy);
        vault.activate(address(reactive), order, homes, block.timestamp + 100);
        uint256 adaBefore = baseToken.balanceOf(ada);

        vm.expectEmit(address(vault));
        emit AjoCircle.ReputationFlagFailed(9, 0, bola);
        vm.prank(baseProxy);
        vault.settleRound(address(reactive), 0, ada, defaulters, block.timestamp + 100, false);

        assertEq(baseToken.balanceOf(ada), adaBefore + 100e6); // Bola's collateral still covered the pot
    }

    // ------------------------------------------------------------ operations

    function test_withdrawEth_onlyOwner() public {
        vm.prank(attacker);
        vm.expectRevert(AjoCircle.NotOwner.selector);
        baseVault.withdrawEth(1);
    }

    function test_withdrawEth_movesOnlyNativeEth() public {
        _joinAll();
        uint256 tokensBefore = baseToken.balanceOf(address(baseVault));
        uint256 ownerBefore = address(this).balance;

        baseVault.withdrawEth(VAULT_ETH);

        assertEq(address(baseVault).balance, 0);
        assertEq(address(this).balance, ownerBefore + VAULT_ETH);
        assertEq(baseToken.balanceOf(address(baseVault)), tokensBefore);
        assertEq(baseVault.collateralOf(ada), COLLATERAL);
    }

    function test_withdrawEth_revertsAboveBalance() public {
        vm.expectRevert(abi.encodeWithSelector(AbstractPayer.InsufficientFunds.selector, VAULT_ETH + 1, VAULT_ETH));
        baseVault.withdrawEth(VAULT_ETH + 1);
    }

    function test_coverDebt_anyonePaysProxyFromVaultEth() public {
        uint256 owed = 0.01 ether;
        vm.mockCall(baseProxy, abi.encodeWithSelector(IPayable.debt.selector, address(baseVault)), abi.encode(owed));
        vm.prank(attacker);
        baseVault.coverDebt();
        assertEq(baseProxy.balance, owed);
        assertEq(address(baseVault).balance, VAULT_ETH - owed);
    }

    function test_pay_onlyProxyCanCollectFees() public {
        vm.prank(attacker);
        vm.expectRevert(abi.encodeWithSelector(AbstractPayer.NotAuthorized.selector, attacker, baseProxy));
        baseVault.pay(1);

        vm.prank(baseProxy);
        baseVault.pay(0.001 ether);
        assertEq(baseProxy.balance, 0.001 ether);
    }
}
