// SPDX-License-Identifier: MIT
// Written with AI help. Second-opinion review of the freeze commit ac02d1a (docs/AUDIT.md, finding Y1, Info):
// a listed token whose code is gone (for example an EIP-7702 delegation that was later cleared) could not be
// taken off the list, because setToken checked for code even when unlisting. Taking a token off the list now
// needs no check; listing still needs a contract with 6 decimals.
pragma solidity 0.8.39;

import {GuardFixture} from "./helpers/GuardFixture.sol";
import {IClawGuard} from "../src/IClawGuard.sol";
import {Outcome, ReasonCode, TokenRule} from "../src/ClawGuardTypes.sol";

contract ReviewYTest is GuardFixture {
    function test_Y1_ACodelessListedTokenCanBeUnlisted() public {
        assertTrue(guard.token(address(usdc)).listed);
        vm.etch(address(usdc), ""); // the token's code is gone
        TokenRule memory off = TokenRule({listed: false, maxPerTransfer: 0});
        vm.expectEmit(address(guard));
        emit IClawGuard.TokenSet(address(usdc), off);
        vm.prank(owner);
        guard.setToken(address(usdc), off);
        assertFalse(guard.token(address(usdc)).listed);

        // A transfer in it is now blocked with a receipt, instead of reverting inside the token call.
        vm.prank(agent);
        (, Outcome outcome, ReasonCode reason) = guard.proposeTransfer(usdcTransfer(1));
        assertEq(uint8(outcome), uint8(Outcome.Blocked));
        assertEq(uint8(reason), uint8(ReasonCode.TOKEN_NOT_LISTED));
    }

    function test_Y1_ListingStillNeedsAContract() public {
        vm.prank(owner);
        vm.expectRevert(abi.encodeWithSelector(IClawGuard.NotAContract.selector, stranger));
        guard.setToken(stranger, TokenRule({listed: true, maxPerTransfer: 1}));
        assertFalse(guard.token(stranger).listed);
    }

    /// For any address: listing an address without code is refused; taking it off the list is accepted.
    function testFuzz_Y1_UnlistingNeverNeedsCode(address t, uint128 cap) public {
        vm.assume(t.code.length == 0);
        vm.startPrank(owner);
        vm.expectRevert(abi.encodeWithSelector(IClawGuard.NotAContract.selector, t));
        guard.setToken(t, TokenRule({listed: true, maxPerTransfer: cap}));
        guard.setToken(t, TokenRule({listed: false, maxPerTransfer: cap}));
        vm.stopPrank();
        assertFalse(guard.token(t).listed);
    }
}
