// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import {Test} from "forge-std/Test.sol";
import {AjoReputation} from "../src/AjoReputation.sol";

contract AjoReputationTest is Test {
    AjoReputation internal rep;
    address internal vault = makeAddr("vault");
    address internal member = makeAddr("member");

    function setUp() public {
        rep = new AjoReputation();
    }

    function test_onlyOwnerAddsWriters() public {
        vm.prank(vault);
        vm.expectRevert(AjoReputation.NotOwner.selector);
        rep.addWriter(vault);

        rep.addWriter(vault);
        assertTrue(rep.isWriter(vault));
    }

    function test_onlyWritersFlag() public {
        vm.prank(vault);
        vm.expectRevert(abi.encodeWithSelector(AjoReputation.NotWriter.selector, vault));
        rep.flag(member);
    }

    function test_flagIncrementsAndEmits() public {
        rep.addWriter(vault);
        vm.expectEmit(address(rep));
        emit AjoReputation.Flagged(member, vault, 1);
        vm.prank(vault);
        rep.flag(member);
        vm.prank(vault);
        rep.flag(member);
        assertEq(rep.defaults(member), 2);
    }
}
