// SPDX-License-Identifier: MIT
// Written with AI help. Owner decision U17 (docs/THREAT_MODEL.md T31, docs/AUDIT.md F4 and K1):
// setLimits and the constructor refuse limits that do not fit together. One pass and one fail at each
// boundary, the order of the checks, no trace on a refusal, the owner check first, and fuzz tests
// against the independent reference in helpers/LimitsRules.sol.
pragma solidity 0.8.39;

import {Vm} from "forge-std/Test.sol";
import {GuardFixture} from "./helpers/GuardFixture.sol";
import {LimitsRules} from "./helpers/LimitsRules.sol";
import {ClawGuard} from "../src/ClawGuard.sol";
import {IClawGuard} from "../src/IClawGuard.sol";
import {Limits, Outcome, ReasonCode} from "../src/ClawGuardTypes.sol";

contract LimitsU17Test is GuardFixture {
    // ------------------------------------------------------------------ helpers

    /// The call reverts with `err`, and the stored limits, the logs and the receipt counter stay as they were.
    function expectRefused(Limits memory l, bytes memory err) internal {
        Limits memory before = guard.limits();
        uint256 idBefore = guard.nextId();
        vm.recordLogs();
        vm.prank(owner);
        vm.expectRevert(err);
        guard.setLimits(l);
        Vm.Log[] memory logs = vm.getRecordedLogs();
        assertEq(logs.length, 0, "a refused setLimits emits nothing");
        assertTrue(LimitsRules.same(guard.limits(), before), "a refused setLimits stores nothing");
        assertEq(guard.nextId(), idBefore);
    }

    function expectAccepted(Limits memory l) internal {
        vm.expectEmit(address(guard));
        emit IClawGuard.LimitsSet(l);
        vm.prank(owner);
        guard.setLimits(l);
        assertTrue(LimitsRules.same(guard.limits(), l), "accepted limits are stored as given");
    }

    function expectConstructorRefused(Limits memory l, bytes memory err) internal {
        vm.expectRevert(err);
        new ClawGuard(owner, agent, guardian, address(engine), l);
    }

    function nowTs() internal view returns (uint64) {
        return uint64(block.timestamp);
    }

    // ------------------------------------------------------------------ boundaries, one pass and one fail each

    function test_U17_DemoLimitsPass() public {
        expectAccepted(demoLimits());
        ClawGuard g = new ClawGuard(owner, agent, guardian, address(engine), demoLimits());
        assertTrue(LimitsRules.same(g.limits(), demoLimits()));
    }

    function test_U17_OrderCapZeroIsRefused_OneIsAccepted() public {
        Limits memory l = demoLimits();
        l.maxOrderNotional = 0;
        expectRefused(l, LimitsRules.zero("maxOrderNotional"));
        l.maxOrderNotional = 1;
        expectAccepted(l);
    }

    function test_U17_DailyCapZeroIsRefused_OneIsAccepted() public {
        Limits memory l = demoLimits();
        l.dailyCap = 0;
        expectRefused(l, LimitsRules.zero("dailyCap"));
        l.maxOrderNotional = 1;
        l.dailyCap = 1;
        expectAccepted(l);
    }

    function test_U17_OrdersPerDayZeroIsRefused_OneIsAccepted() public {
        Limits memory l = demoLimits();
        l.maxOrdersPerDay = 0;
        expectRefused(l, LimitsRules.zero("maxOrdersPerDay"));
        l.maxOrdersPerDay = 1;
        expectAccepted(l);
    }

    function test_U17_LeverageZeroIsRefused_OneAndMaxAreAccepted() public {
        Limits memory l = demoLimits();
        l.maxLeverage = 0;
        expectRefused(l, LimitsRules.zero("maxLeverage"));
        l.maxLeverage = 1;
        expectAccepted(l);
        l.maxLeverage = type(uint8).max;
        expectAccepted(l);
    }

    function test_U17_OrderCapAtDailyCapPasses_AboveIsRefused() public {
        Limits memory l = demoLimits();
        l.maxOrderNotional = l.dailyCap;
        expectAccepted(l);
        l.maxOrderNotional = l.dailyCap + 1;
        expectRefused(
            l, abi.encodeWithSelector(IClawGuard.OrderCapAboveDailyCap.selector, l.maxOrderNotional, l.dailyCap)
        );
    }

    function test_U17_ExpiryAtTheBlockTimeIsRefused_OneSecondLaterPasses() public {
        Limits memory l = demoLimits();
        l.expiresAt = nowTs();
        expectRefused(l, abi.encodeWithSelector(IClawGuard.ExpiryNotInFuture.selector, nowTs(), nowTs()));
        l.expiresAt = nowTs() - 1;
        expectRefused(l, abi.encodeWithSelector(IClawGuard.ExpiryNotInFuture.selector, nowTs() - 1, nowTs()));
        l.expiresAt = nowTs() + 1;
        expectAccepted(l);
        l.expiresAt = type(uint64).max;
        expectAccepted(l);
    }

    /// The threshold stays the owner's choice (owner's answer, 21 Nov): 0 holds every order; at or above the
    /// per-order cap only orders the agent flags are held.
    function test_U17_ConfirmThresholdIsTheOwnersChoice() public {
        Limits memory l = demoLimits();
        l.confirmAbove = 0;
        expectAccepted(l);
        l.confirmAbove = l.maxOrderNotional;
        expectAccepted(l);
        l.confirmAbove = type(uint128).max;
        expectAccepted(l);
    }

    function test_U17_ConstructorRefusesTheSameLimits() public {
        Limits memory l = demoLimits();
        l.maxOrderNotional = 0;
        expectConstructorRefused(l, LimitsRules.zero("maxOrderNotional"));
        l = demoLimits();
        l.dailyCap = 0;
        expectConstructorRefused(l, LimitsRules.zero("dailyCap"));
        l = demoLimits();
        l.maxOrdersPerDay = 0;
        expectConstructorRefused(l, LimitsRules.zero("maxOrdersPerDay"));
        l = demoLimits();
        l.maxLeverage = 0;
        expectConstructorRefused(l, LimitsRules.zero("maxLeverage"));
        l = demoLimits();
        l.maxOrderNotional = l.dailyCap + 1;
        expectConstructorRefused(
            l, abi.encodeWithSelector(IClawGuard.OrderCapAboveDailyCap.selector, l.maxOrderNotional, l.dailyCap)
        );
        l = demoLimits();
        l.expiresAt = nowTs();
        expectConstructorRefused(l, abi.encodeWithSelector(IClawGuard.ExpiryNotInFuture.selector, nowTs(), nowTs()));
    }

    /// The role checks keep running first in the constructor: a bad role gives the same error as before.
    function test_U17_ConstructorChecksRolesBeforeLimits() public {
        Limits memory l = demoLimits();
        l.dailyCap = 0;
        vm.expectRevert(IClawGuard.ZeroAddress.selector);
        new ClawGuard(address(0), agent, guardian, address(engine), l);
        vm.expectRevert(IClawGuard.AgentIsPrivileged.selector);
        new ClawGuard(owner, owner, guardian, address(engine), l);
        vm.expectRevert(abi.encodeWithSelector(IClawGuard.NotAContract.selector, stranger));
        new ClawGuard(owner, agent, guardian, stranger, l);
    }

    // ------------------------------------------------------------------ order, owner check, renewal

    function test_U17_FirstFailureWinsInTheDocumentedOrder() public {
        Limits memory l = Limits({
            maxOrderNotional: 0, dailyCap: 0, maxOrdersPerDay: 0, maxLeverage: 0, expiresAt: 0, confirmAbove: 0
        });
        expectRefused(l, LimitsRules.zero("maxOrderNotional"));
        l.maxOrderNotional = 2;
        expectRefused(l, LimitsRules.zero("dailyCap"));
        l.dailyCap = 1;
        expectRefused(l, LimitsRules.zero("maxOrdersPerDay"));
        l.maxOrdersPerDay = 1;
        expectRefused(l, LimitsRules.zero("maxLeverage"));
        l.maxLeverage = 1;
        expectRefused(l, abi.encodeWithSelector(IClawGuard.OrderCapAboveDailyCap.selector, 2, 1));
        l.dailyCap = 2;
        expectRefused(l, abi.encodeWithSelector(IClawGuard.ExpiryNotInFuture.selector, 0, nowTs()));
        l.expiresAt = nowTs() + 1;
        expectAccepted(l);
    }

    /// The `keys` demo story has the agent try setLimits with the largest values (story.ts step 17): it must
    /// still revert NotOwner, and so must refused values from anyone but the owner.
    function test_U17_NotOwnerWinsOverTheLimitChecks() public {
        Limits memory storyValues = Limits({
            maxOrderNotional: type(uint128).max,
            dailyCap: type(uint128).max,
            maxOrdersPerDay: type(uint32).max,
            maxLeverage: type(uint8).max,
            expiresAt: uint64(2 ** 63),
            confirmAbove: type(uint128).max
        });
        Limits memory zeros;
        address[3] memory callers = [agent, guardian, stranger];
        for (uint256 i = 0; i < callers.length; i++) {
            vm.startPrank(callers[i]);
            vm.expectRevert(IClawGuard.NotOwner.selector);
            guard.setLimits(storyValues);
            vm.expectRevert(IClawGuard.NotOwner.selector);
            guard.setLimits(zeros);
            vm.stopPrank();
        }
        assertTrue(LimitsRules.same(guard.limits(), demoLimits()));
        // The story's values fit together, so the owner could set them.
        expectAccepted(storyValues);
    }

    /// After the rules expire the guard blocks everything (RULES_EXPIRED). The owner renews them with a new
    /// expiry; keeping the old one is refused, so an expired rule set is never stored again by mistake.
    function test_U17_ExpiredRulesAreRenewedWithANewExpiry() public {
        vm.warp(demoLimits().expiresAt + 1);
        vm.prank(agent);
        (, Outcome outcome, ReasonCode reason) = guard.proposeOrder(btcOrder(50_000));
        assertEq(uint8(outcome), uint8(Outcome.Blocked));
        assertEq(uint8(reason), uint8(ReasonCode.RULES_EXPIRED));

        Limits memory l = demoLimits();
        l.maxLeverage = 2;
        expectRefused(l, abi.encodeWithSelector(IClawGuard.ExpiryNotInFuture.selector, l.expiresAt, nowTs()));
        l.expiresAt = nowTs() + 7 days;
        expectAccepted(l);
        vm.prank(agent);
        (, outcome, reason) = guard.proposeOrder(btcOrder(50_000));
        assertEq(uint8(outcome), uint8(Outcome.Allowed));
        assertEq(uint8(reason), uint8(ReasonCode.OK));
    }

    // ------------------------------------------------------------------ fuzz (10,000 runs)

    /// Random limits at a random block time: setLimits succeeds exactly when the reference says they fit
    /// together, stores them as given, and otherwise reverts with the reference's error and changes nothing.
    function testFuzz_U17_SetLimitsAcceptsExactlyTheConsistentOnes(Limits memory l, uint64 blockTime, uint8 zeros)
        public
    {
        l = _withZeros(l, zeros);
        vm.warp(bound(blockTime, 1, type(uint64).max - 1));
        bytes memory err = LimitsRules.expectedError(l, block.timestamp);
        if (err.length == 0) {
            expectAccepted(l);
        } else {
            expectRefused(l, err);
        }
    }

    /// The constructor applies the same reference.
    function testFuzz_U17_ConstructorAcceptsExactlyTheConsistentOnes(Limits memory l, uint64 blockTime, uint8 zeros)
        public
    {
        l = _withZeros(l, zeros);
        vm.warp(bound(blockTime, 1, type(uint64).max - 1));
        bytes memory err = LimitsRules.expectedError(l, block.timestamp);
        if (err.length == 0) {
            ClawGuard g = new ClawGuard(owner, agent, guardian, address(engine), l);
            assertTrue(LimitsRules.same(g.limits(), l));
        } else {
            expectConstructorRefused(l, err);
        }
    }

    /// Half of the runs zero some fields, so every zero check is reached often (random values are rarely 0).
    function _withZeros(Limits memory l, uint8 zeros) private pure returns (Limits memory) {
        if (zeros & 0x80 == 0) return l;
        if (zeros & 0x01 != 0) l.maxOrderNotional = 0;
        if (zeros & 0x02 != 0) l.dailyCap = 0;
        if (zeros & 0x04 != 0) l.maxOrdersPerDay = 0;
        if (zeros & 0x08 != 0) l.maxLeverage = 0;
        return l;
    }
}
