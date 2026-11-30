// SPDX-License-Identifier: MIT
// Written with AI help. Stateful invariants over random sequences of proposals, approvals,
// rejections, pauses and day changes (CLAUDE.md §4 M2: daily allowed notional never exceeds the
// daily cap).
pragma solidity 0.8.39;

import {GuardFixture} from "../helpers/GuardFixture.sol";
import {GuardHandler} from "./GuardHandler.sol";
import {DayState, Limits} from "../../src/ClawGuardTypes.sol";

/// forge-config: default.invariant.depth = 128
contract ClawGuardInvariantTest is GuardFixture {
    GuardHandler internal handler;
    uint256 internal constant VAULT_START = 100e6;

    function setUp() public override {
        super.setUp();
        // Rules that do not expire during the run, and a daily cap low enough to bind often. Measured
        // with a reason-code probe: with the demo values (1200, 10) the cap was almost never reached,
        // and with a low count the count rule fired first (small transfers use up the count).
        Limits memory l = demoLimits();
        l.expiresAt = type(uint64).max;
        l.dailyCap = 600e6;
        l.maxOrdersPerDay = 20;
        vm.prank(owner);
        guard.setLimits(l);
        handler = new GuardHandler(guard, usdc, owner, agent, guardian, receiver, stranger);
        targetContract(address(handler));
    }

    /// The brief's M2 invariant.
    function invariant_DailyAllowedNeverExceedsTheDailyCap() public view {
        assertLe(guard.today().spent, guard.limits().dailyCap);
    }

    /// The guard's counters equal what the handler saw allowed today (no hidden spend, none lost).
    function invariant_CountersMatchWhatWasAllowed() public view {
        DayState memory d = guard.today();
        uint256 day = block.timestamp / 1 days;
        assertEq(d.spent, handler.ghostSpent(day));
        assertEq(d.count, handler.ghostCount(day));
    }

    function invariant_DailyCountWithinTheLimit() public view {
        assertLe(guard.today().count, guard.limits().maxOrdersPerDay);
    }

    /// The venue only ever saw allowed orders (direct proposals and approved held orders).
    function invariant_VenueSawOnlyAllowedOrders() public view {
        assertEq(venue.ordersAccepted(), handler.ghostOrdersSentToVenue());
    }

    /// Tokens only leave the vault to the listed receiver, and none appear or vanish.
    function invariant_VaultTokensConserved() public view {
        assertEq(usdc.balanceOf(stranger), 0);
        assertEq(usdc.balanceOf(receiver), handler.ghostTransferred());
        assertEq(usdc.balanceOf(address(guard)) + usdc.balanceOf(receiver), VAULT_START);
    }

    /// Roles never move during agent and guardian activity.
    function invariant_RolesUnchanged() public view {
        assertEq(guard.owner(), owner);
        assertEq(guard.agent(), agent);
        assertEq(guard.guardian(), guardian);
    }
}
