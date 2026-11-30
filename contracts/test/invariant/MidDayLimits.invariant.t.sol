// SPDX-License-Identifier: MIT
// Written with AI help. Second-opinion review of the freeze commit 9c0e1b4 (docs/AUDIT.md Z3 and Z2), owner
// decision U25. One handler mixes the owner changing the limits mid-day, the owner editing the receiver list
// and the agent key, day changes, and proposals answered by the real engine or by an engine that allows
// everything at the honest value. Invariants: no allowed proposal ever passes the daily cap or the daily count
// in force when it is allowed, the stored limits always fit together, and the agent is never a listed receiver.
pragma solidity 0.8.39;

import {CommonBase} from "forge-std/Base.sol";
import {StdCheats} from "forge-std/StdCheats.sol";
import {StdUtils} from "forge-std/StdUtils.sol";
import {GuardFixture} from "../helpers/GuardFixture.sol";
import {LimitsRules} from "../helpers/LimitsRules.sol";
import {ClawGuard} from "../../src/ClawGuard.sol";
import {IPolicyEngine} from "../../src/IPolicyEngine.sol";
import {TestToken} from "../../src/TestToken.sol";
import {DayState, Limits, Order, Outcome, ReasonCode, Transfer} from "../../src/ClawGuardTypes.sol";

contract MidDayHandler is CommonBase, StdCheats, StdUtils {
    ClawGuard internal immutable GUARD;
    TestToken internal immutable USDC;
    address internal immutable ENGINE;
    address internal immutable OWNER;
    address[3] internal people;

    uint256 public overLimits; // allowed proposals that left the counters past the limits in force
    uint256 public allowed; // allowed proposals seen (so the run is not empty)
    uint256 public limitChanges;

    constructor(ClawGuard guard, TestToken usdc, address engine, address owner, address[3] memory people_) {
        GUARD = guard;
        USDC = usdc;
        ENGINE = engine;
        OWNER = owner;
        people = people_;
    }

    /// The owner sets limits that fit together (U17), any time of day: caps may drop below what is spent today.
    function setLimits(uint256 seed) external {
        uint256 daily = bound(seed, 1, 1500);
        Limits memory l = Limits({
            maxOrderNotional: uint128(bound(seed >> 16, 1, daily)) * 1e6,
            // casting to uint128 cannot truncate: daily is at most 1500
            // forge-lint: disable-next-line(unsafe-typecast)
            dailyCap: uint128(daily) * 1e6,
            maxOrdersPerDay: uint32(bound(seed >> 32, 1, 12)),
            maxLeverage: uint8(bound(seed >> 48, 1, 5)),
            expiresAt: uint64(block.timestamp + bound(seed >> 64, 1 hours, 30 days)),
            confirmAbove: (seed >> 96) % 4 == 0 ? 300e6 : type(uint128).max
        });
        vm.prank(OWNER);
        GUARD.setLimits(l);
        limitChanges++;
    }

    function proposeOrder(uint256 seed, bool lying) external {
        Order memory o = Order({
            market: "BTC",
            isBuy: seed % 2 == 0,
            size: uint128(bound(seed >> 8, 1, 1e6)), // up to 0.01 BTC, the market max
            limitPrice: uint128(bound(seed >> 40, 1, 100_000)) * 1e6,
            leverage: uint8(bound(seed >> 80, 1, 3)),
            ownerOkRequested: false
        });
        if (lying) {
            uint256 p = uint256(o.size) * o.limitPrice;
            vm.mockCall(
                ENGINE,
                abi.encodeWithSelector(IPolicyEngine.checkOrder.selector),
                abi.encode(Outcome.Allowed, ReasonCode.OK, p / 1e8 + (p % 1e8 == 0 ? 0 : 1))
            );
        }
        DayState memory before = GUARD.today();
        vm.prank(GUARD.agent());
        try GUARD.proposeOrder(o) {} catch {}
        vm.clearMockedCalls();
        _check(before);
    }

    function proposeTransfer(uint256 amount, bool lying) external {
        if (lying) {
            vm.mockCall(
                ENGINE,
                abi.encodeWithSelector(IPolicyEngine.checkTransfer.selector),
                abi.encode(Outcome.Allowed, ReasonCode.OK)
            );
        }
        DayState memory before = GUARD.today();
        vm.prank(GUARD.agent());
        try GUARD.proposeTransfer(
            Transfer({token: address(USDC), to: people[2], amount: uint128(bound(amount, 1, 5)) * 1e6})
        ) {}
            catch {}
        vm.clearMockedCalls();
        _check(before);
    }

    /// The owner edits the receiver list; listing the agent must be refused (Z2).
    function setReceiver(uint256 who, bool listed) external {
        address r = who % 4 == 3 ? GUARD.agent() : people[who % 3];
        vm.prank(OWNER);
        try GUARD.setReceiver(r, listed) {} catch {}
    }

    /// The owner replaces the agent key; a listed receiver must be refused (Z2).
    function setAgent(uint256 who) external {
        vm.prank(OWNER);
        try GUARD.setAgent(people[who % 3]) {} catch {}
    }

    function warp(uint256 secondsAhead) external {
        skip(bound(secondsAhead, 1, 9 hours));
    }

    /// `before` is read in the same block as the proposal, so a higher count means it was allowed today.
    function _check(DayState memory before) internal {
        DayState memory d = GUARD.today();
        if (d.count > before.count) {
            allowed++;
            Limits memory l = GUARD.limits();
            if (d.spent > l.dailyCap || d.count > l.maxOrdersPerDay) overLimits++;
        }
    }
}

/// forge-config: default.invariant.depth = 128
contract MidDayLimitsInvariantTest is GuardFixture {
    MidDayHandler internal handler;

    function setUp() public override {
        super.setUp();
        address[3] memory people = [agent, makeAddr("agent2"), receiver];
        handler = new MidDayHandler(guard, usdc, address(engine), owner, people);
        targetContract(address(handler));
    }

    function invariant_Z3_AllowedNeverPassesTheLimitsInForce() public view {
        assertEq(handler.overLimits(), 0);
    }

    function invariant_Z3_StoredLimitsAlwaysFitTogether() public view {
        assertTrue(LimitsRules.fitTogether(guard.limits()));
    }

    function invariant_Z2_TheAgentIsNeverAListedReceiver() public view {
        assertFalse(guard.isReceiver(guard.agent()));
    }
}
