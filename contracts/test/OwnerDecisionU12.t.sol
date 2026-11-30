// SPDX-License-Identifier: MIT
// Owner decision U12 (docs/AUDIT.md R3, R4, R6, R9): a cap on orders waiting for the owner, no
// approve for a held order from a replaced agent key, 6-decimal tokens only, and renounce only while
// paused. One pass and one fail per rule, plus a fuzz test on the held-order count.
pragma solidity 0.8.39;

import {GuardFixture} from "./helpers/GuardFixture.sol";
import {IClawGuard} from "../src/IClawGuard.sol";
import {Kind, Order, Outcome, ReasonCode, TokenRule} from "../src/ClawGuardTypes.sol";

contract EighteenDecimals {
    function decimals() external pure returns (uint8) {
        return 18;
    }
}

contract RevertingDecimals {
    function decimals() external pure returns (uint8) {
        revert("no");
    }
}

contract OwnerDecisionU12Test is GuardFixture {
    address internal newAgent = makeAddr("newAgent");

    /// 0.001 BTC at 50000 = 50 quote units, with the agent asking for the owner's OK: held.
    function heldOrder() internal pure returns (Order memory o) {
        o = Order({
            market: BTC, isBuy: true, size: BTC_UNIT / 1000, limitPrice: 50_000 * Q, leverage: 1, ownerOkRequested: true
        });
    }

    function holdOne() internal returns (uint256 id) {
        vm.prank(agent);
        (id,,) = guard.proposeOrder(heldOrder());
    }

    function heldNow() internal view returns (uint256 n) {
        for (uint256 id = 0; id < guard.nextId(); id++) {
            if (guard.isPending(id)) n++;
        }
    }

    // ------------------------------------------------------------------ R3: cap on held orders

    function test_R3_TheEleventhHeldOrderIsRefused() public {
        uint256 max = guard.MAX_HELD_ORDERS();
        assertEq(max, 10);
        for (uint256 i = 0; i < max; i++) {
            holdOne();
        }
        assertEq(guard.heldCount(), max);
        uint256 next = guard.nextId();
        vm.prank(agent);
        vm.expectRevert(IClawGuard.TooManyHeld.selector);
        guard.proposeOrder(heldOrder());
        assertEq(guard.nextId(), next, "a refused proposal uses no id");
    }

    function test_R3_ApprovingOrRejectingFreesASlot() public {
        for (uint256 i = 0; i < guard.MAX_HELD_ORDERS(); i++) {
            holdOne();
        }
        vm.startPrank(owner);
        guard.approvePending(0);
        assertEq(guard.heldCount(), 9);
        guard.rejectPending(1);
        assertEq(guard.heldCount(), 8);
        vm.stopPrank();
        holdOne();
        holdOne();
        assertEq(guard.heldCount(), 10);
    }

    function test_R3_AFullQueueDoesNotStopAllowedOrBlockedProposals() public {
        for (uint256 i = 0; i < guard.MAX_HELD_ORDERS(); i++) {
            holdOne();
        }
        vm.startPrank(agent);
        (, Outcome allowed,) = guard.proposeOrder(btcOrder(50_000)); // 250, within limits
        Order memory doge = btcOrder(50_000);
        doge.market = DOGE;
        (, Outcome blocked, ReasonCode why) = guard.proposeOrder(doge);
        vm.stopPrank();
        assertEq(uint8(allowed), uint8(Outcome.Allowed));
        assertEq(uint8(blocked), uint8(Outcome.Blocked));
        assertEq(uint8(why), uint8(ReasonCode.MARKET_NOT_LISTED));
    }

    /// Any mix of holds, approvals and rejections: heldCount is the number of orders the guard
    /// holds, and never more than MAX_HELD_ORDERS.
    function testFuzz_R3_HeldCountIsTheNumberOfHeldOrders(uint256 seed) public {
        uint256 max = guard.MAX_HELD_ORDERS();
        for (uint256 step = 0; step < 40; step++) {
            uint256 action = uint256(keccak256(abi.encode(seed, step))) % 3;
            uint256 open = guard.heldCount();
            if (action == 0 || open == 0) {
                vm.prank(agent);
                if (open >= max) vm.expectRevert(IClawGuard.TooManyHeld.selector);
                guard.proposeOrder(heldOrder());
            } else {
                uint256 id;
                while (!guard.isPending(id)) id++;
                vm.prank(owner);
                if (action == 1) guard.rejectPending(id);
                else guard.approvePending(id);
            }
            assertEq(guard.heldCount(), heldNow());
            assertLe(guard.heldCount(), max);
        }
    }

    // ------------------------------------------------------------------ R4: held order from a replaced agent

    function test_R4_AHeldOrderFromAReplacedAgentCannotBeApproved() public {
        uint256 id = holdOne();
        vm.startPrank(owner);
        guard.setAgent(newAgent);
        vm.expectRevert(abi.encodeWithSelector(IClawGuard.HeldByFormerAgent.selector, id));
        guard.approvePending(id);
        assertTrue(guard.isPending(id), "still held, so it can be rejected");

        vm.expectEmit(true, true, false, true, address(guard));
        emit IClawGuard.Decision(
            id,
            agent,
            Kind.Order,
            Outcome.Blocked,
            ReasonCode.NEEDS_OWNER_OK,
            keccak256(abi.encode(heldOrder())),
            uint64(block.timestamp)
        );
        guard.rejectPending(id);
        vm.stopPrank();
        assertFalse(guard.isPending(id));
        assertEq(guard.heldCount(), 0);
        assertEq(venue.ordersAccepted(), 0, "nothing reached the venue");
    }

    function test_R4_TheCurrentAgentsHeldOrderCanStillBeApproved() public {
        vm.prank(owner);
        guard.setAgent(newAgent);
        vm.prank(newAgent);
        (uint256 id,,) = guard.proposeOrder(heldOrder());
        vm.prank(owner);
        (Outcome outcome,) = guard.approvePending(id);
        assertEq(uint8(outcome), uint8(Outcome.Allowed));
        assertEq(venue.ordersAccepted(), 1);
    }

    function test_R4_PuttingTheSameKeyBackMakesItsHeldOrderApprovableAgain() public {
        uint256 id = holdOne();
        vm.startPrank(owner);
        guard.setAgent(newAgent);
        guard.setAgent(agent);
        (Outcome outcome,) = guard.approvePending(id);
        vm.stopPrank();
        assertEq(uint8(outcome), uint8(Outcome.Allowed));
    }

    // ------------------------------------------------------------------ R6: 6-decimal tokens only

    function test_R6_ASixDecimalTokenCanBeListed() public {
        vm.prank(owner);
        guard.setToken(address(usdc), TokenRule({listed: true, maxPerTransfer: 3 * Q}));
        assertEq(guard.token(address(usdc)).maxPerTransfer, 3 * Q);
    }

    function test_R6_AnEighteenDecimalTokenIsRefused() public {
        address t = address(new EighteenDecimals());
        vm.prank(owner);
        vm.expectRevert(abi.encodeWithSelector(IClawGuard.TokenNotSixDecimals.selector, t));
        guard.setToken(t, TokenRule({listed: true, maxPerTransfer: 1}));
    }

    function test_R6_AContractWithoutDecimalsIsRefused() public {
        address noDecimals = address(venue);
        address reverting = address(new RevertingDecimals());
        vm.startPrank(owner);
        vm.expectRevert(abi.encodeWithSelector(IClawGuard.TokenNotSixDecimals.selector, noDecimals));
        guard.setToken(noDecimals, TokenRule({listed: true, maxPerTransfer: 1}));
        vm.expectRevert(abi.encodeWithSelector(IClawGuard.TokenNotSixDecimals.selector, reverting));
        guard.setToken(reverting, TokenRule({listed: true, maxPerTransfer: 1}));
        vm.stopPrank();
    }

    function test_R6_TakingAnyTokenOffTheListNeedsNoDecimalsCheck() public {
        address t = address(new EighteenDecimals());
        vm.prank(owner);
        guard.setToken(t, TokenRule({listed: false, maxPerTransfer: 0}));
        assertFalse(guard.token(t).listed);
    }

    // ------------------------------------------------------------------ R9: renounce only while paused

    function test_R9_RenounceIsRefusedWhileTheGuardRuns() public {
        bytes32 confirm = guard.RENOUNCE_CONFIRMATION();
        vm.prank(owner);
        vm.expectRevert(IClawGuard.NotPaused.selector);
        guard.renounceOwnership(confirm);
        assertEq(guard.owner(), owner);
    }

    function test_R9_RenounceWhilePausedStopsTheAgentForGood() public {
        bytes32 confirm = guard.RENOUNCE_CONFIRMATION();
        vm.prank(guardian);
        guard.pause();
        vm.prank(owner);
        guard.renounceOwnership(confirm);
        assertEq(guard.owner(), address(0));

        vm.prank(owner);
        vm.expectRevert(IClawGuard.NotOwner.selector);
        guard.unpause();
        vm.prank(agent);
        (, Outcome outcome, ReasonCode reason) = guard.proposeOrder(btcOrder(50_000));
        assertEq(uint8(outcome), uint8(Outcome.Blocked));
        assertEq(uint8(reason), uint8(ReasonCode.PAUSED));
    }
}
