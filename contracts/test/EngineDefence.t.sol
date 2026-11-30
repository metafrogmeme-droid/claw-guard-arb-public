// SPDX-License-Identifier: MIT
// ClawGuard against a non-conforming engine (docs/AUDIT.md R1, R2, R11; owner decision U11): the
// engine's answer is replaced with vm.mockCall, so the guard alone has to keep pause, expiry, the
// order value, the daily count and the daily cap, and refuse an answer it cannot word.
// U16 (docs/AUDIT.md N1): an answer that lets a proposal through must also pass the guard's own copy of
// every per-proposal rule. Each rule is tested on its own, at the boundary (passes) and one unit past
// it (EngineFault), and every refusal is shown to change nothing and to write no receipt.
pragma solidity 0.8.39;

import {GuardFixture} from "./helpers/GuardFixture.sol";
import {IClawGuard} from "../src/IClawGuard.sol";
import {IPolicyEngine} from "../src/IPolicyEngine.sol";
import {TestToken} from "../src/TestToken.sol";
import {Kind, Limits, MarketRule, Order, Outcome, ReasonCode, TokenRule, Transfer} from "../src/ClawGuardTypes.sol";
import {Vm} from "forge-std/Vm.sol";

contract EngineDefenceTest is GuardFixture {
    /// size × limit price, rounded up: what the guard counts (the same formula as both engines).
    function value(Order memory o) internal pure returns (uint256) {
        uint256 p = uint256(o.size) * o.limitPrice;
        return p / 1e8 + (p % 1e8 == 0 ? 0 : 1);
    }

    function engineSaysOrder(Outcome o, ReasonCode r, uint256 notional) internal {
        vm.mockCall(
            address(engine), abi.encodeWithSelector(IPolicyEngine.checkOrder.selector), abi.encode(o, r, notional)
        );
    }

    function engineSaysTransfer(Outcome o, ReasonCode r) internal {
        vm.mockCall(address(engine), abi.encodeWithSelector(IPolicyEngine.checkTransfer.selector), abi.encode(o, r));
    }

    function expectDecision(uint256 id, Kind kind, Outcome o, ReasonCode r, bytes32 payloadHash) internal {
        vm.expectEmit(address(guard));
        emit IClawGuard.Decision(id, agent, kind, o, r, payloadHash, uint64(block.timestamp));
    }

    // ------------------------------------------------------------------ R1: order value and daily count

    function test_RevertWhen_EngineUnderstatesTheOrderValue() public {
        Order memory o = btcOrder(50_000);
        engineSaysOrder(Outcome.Allowed, ReasonCode.OK, 0);
        vm.prank(agent);
        vm.expectRevert(IClawGuard.EngineFault.selector);
        guard.proposeOrder(o);
    }

    function test_RevertWhen_EngineOverstatesTheOrderValue() public {
        Order memory o = btcOrder(50_000);
        engineSaysOrder(Outcome.Blocked, ReasonCode.ABOVE_ORDER_CAP, value(o) + 1);
        vm.prank(agent);
        vm.expectRevert(IClawGuard.EngineFault.selector);
        guard.proposeOrder(o);
    }

    function test_RevertWhen_EngineAllowsPastTheDailyCount() public {
        Limits memory l = demoLimits();
        l.maxOrdersPerDay = 2;
        vm.prank(owner);
        guard.setLimits(l);
        Order memory o = btcOrder(1000); // 5 quote units, far under every cap
        engineSaysOrder(Outcome.Allowed, ReasonCode.OK, value(o));
        vm.startPrank(agent);
        guard.proposeOrder(o);
        guard.proposeOrder(o);
        vm.expectRevert(IClawGuard.EngineFault.selector);
        guard.proposeOrder(o);
        vm.stopPrank();
        assertEq(guard.today().count, 2);
        assertEq(venue.ordersAccepted(), 2);
    }

    function test_RevertWhen_EngineAllowsATransferPastTheDailyCount() public {
        Limits memory l = demoLimits();
        l.maxOrdersPerDay = 1;
        vm.prank(owner);
        guard.setLimits(l);
        engineSaysTransfer(Outcome.Allowed, ReasonCode.OK);
        vm.startPrank(agent);
        guard.proposeTransfer(usdcTransfer(1));
        vm.expectRevert(IClawGuard.EngineFault.selector);
        guard.proposeTransfer(usdcTransfer(1));
        vm.stopPrank();
        assertEq(usdc.balanceOf(receiver), 1 * Q);
    }

    // ------------------------------------------------------------------ R2: pause and expiry

    function test_PauseHoldsWhateverTheEngineSays() public {
        vm.prank(guardian);
        guard.pause();
        Order memory o = btcOrder(50_000);
        engineSaysOrder(Outcome.Allowed, ReasonCode.OK, value(o));
        expectDecision(0, Kind.Order, Outcome.Blocked, ReasonCode.PAUSED, keccak256(abi.encode(o)));
        vm.prank(agent);
        (, Outcome outcome, ReasonCode reason) = guard.proposeOrder(o);
        assertEq(uint8(outcome), uint8(Outcome.Blocked));
        assertEq(uint8(reason), uint8(ReasonCode.PAUSED));
        assertEq(venue.ordersAccepted(), 0);
        assertEq(guard.today().count, 0);
    }

    function test_PauseHoldsForTransfersWhateverTheEngineSays() public {
        vm.prank(guardian);
        guard.pause();
        engineSaysTransfer(Outcome.Allowed, ReasonCode.OK);
        uint256 before = usdc.balanceOf(address(guard));
        vm.prank(agent);
        (, Outcome outcome, ReasonCode reason) = guard.proposeTransfer(usdcTransfer(1));
        assertEq(uint8(outcome), uint8(Outcome.Blocked));
        assertEq(uint8(reason), uint8(ReasonCode.PAUSED));
        assertEq(usdc.balanceOf(address(guard)), before);
    }

    function test_ExpiryHoldsWhateverTheEngineSays() public {
        vm.warp(demoLimits().expiresAt + 1);
        Order memory o = btcOrder(50_000);
        engineSaysOrder(Outcome.Allowed, ReasonCode.OK, value(o));
        vm.prank(agent);
        (, Outcome outcome, ReasonCode reason) = guard.proposeOrder(o);
        assertEq(uint8(outcome), uint8(Outcome.Blocked));
        assertEq(uint8(reason), uint8(ReasonCode.RULES_EXPIRED));
        assertEq(venue.ordersAccepted(), 0);
    }

    function test_ApproveWhilePausedIsBlockedWhateverTheEngineSays() public {
        Order memory o = btcOrder(70_000); // 350 quote units: held by the real engine
        vm.prank(agent);
        (uint256 id, Outcome held,) = guard.proposeOrder(o);
        assertEq(uint8(held), uint8(Outcome.NeedsOwnerOk));
        vm.prank(guardian);
        guard.pause();
        engineSaysOrder(Outcome.Allowed, ReasonCode.OK, value(o));
        vm.prank(owner);
        (Outcome outcome, ReasonCode reason) = guard.approvePending(id);
        assertEq(uint8(outcome), uint8(Outcome.Blocked));
        assertEq(uint8(reason), uint8(ReasonCode.PAUSED));
        assertEq(venue.ordersAccepted(), 0);
    }

    // ------------------------------------------------------------------ R11: only pairs the decoder can word

    function test_RevertWhen_EngineAnswersAnInvalidOrderPair() public {
        Order memory o = btcOrder(50_000);
        Outcome[4] memory outs = [Outcome.Allowed, Outcome.Blocked, Outcome.Blocked, Outcome.NeedsOwnerOk];
        ReasonCode[4] memory rs =
            [ReasonCode.MARKET_NOT_LISTED, ReasonCode.OK, ReasonCode.NEEDS_OWNER_OK, ReasonCode.OK];
        for (uint256 i = 0; i < 4; i++) {
            engineSaysOrder(outs[i], rs[i], value(o));
            vm.prank(agent);
            vm.expectRevert(IClawGuard.EngineFault.selector);
            guard.proposeOrder(o);
        }
        assertEq(guard.nextId(), 0);
    }

    function test_RevertWhen_EngineHoldsATransfer() public {
        engineSaysTransfer(Outcome.NeedsOwnerOk, ReasonCode.NEEDS_OWNER_OK);
        vm.prank(agent);
        vm.expectRevert(IClawGuard.EngineFault.selector);
        guard.proposeTransfer(usdcTransfer(1));
        engineSaysTransfer(Outcome.Allowed, ReasonCode.ABOVE_TRANSFER_CAP);
        vm.prank(agent);
        vm.expectRevert(IClawGuard.EngineFault.selector);
        guard.proposeTransfer(usdcTransfer(1));
        assertEq(guard.nextId(), 0);
    }

    // ------------------------------------------------------------------ any answer at all

    /// Whatever a non-conforming engine answers, the guard never counts past the daily cap or count,
    /// never sends an order while paused, and the venue only sees what the counters show.
    function testFuzz_NoEngineAnswerGetsPastTheGuard(
        uint8 outcomeSeed,
        uint8 reasonSeed,
        uint256 claimed,
        uint32 price,
        bool pause
    ) public {
        Outcome outcome = Outcome(bound(outcomeSeed, 0, 2));
        ReasonCode reason = ReasonCode(bound(reasonSeed, 0, 11));
        Order memory o = btcOrder(uint128(bound(price, 1, 100_000)));
        uint256 honest = value(o);
        uint256 reported = claimed % 3 == 0 ? honest : claimed; // often honest, so allowed paths run too
        if (pause) {
            vm.prank(guardian);
            guard.pause();
        }
        engineSaysOrder(outcome, reason, reported);
        for (uint256 i = 0; i < 15; i++) {
            vm.prank(agent);
            try guard.proposeOrder(o) {} catch {}
        }
        Limits memory l = demoLimits();
        assertLe(guard.today().spent, l.dailyCap);
        assertLe(guard.today().count, l.maxOrdersPerDay);
        assertEq(venue.ordersAccepted(), guard.today().count);
        if (pause) assertEq(venue.ordersAccepted(), 0);
    }

    // ------------------------------------------------------------------ U16 / N1: the guard's own rule copy

    /// Everything a refused call could have touched.
    struct Snap {
        uint256 nextId;
        uint128 spent;
        uint32 count;
        uint256 heldCount;
        uint256 venueOrders;
        uint256 vault;
        uint256 receiverBal;
        uint256 strangerBal;
    }

    function snap() internal view returns (Snap memory x) {
        x.nextId = guard.nextId();
        x.spent = guard.today().spent;
        x.count = guard.today().count;
        x.heldCount = guard.heldCount();
        x.venueOrders = venue.ordersAccepted();
        x.vault = usdc.balanceOf(address(guard));
        x.receiverBal = usdc.balanceOf(receiver);
        x.strangerBal = usdc.balanceOf(stranger);
    }

    function assertSame(Snap memory a, Snap memory b) internal pure {
        assertEq(a.nextId, b.nextId, "nextId");
        assertEq(a.spent, b.spent, "spent");
        assertEq(a.count, b.count, "count");
        assertEq(a.heldCount, b.heldCount, "heldCount");
        assertEq(a.venueOrders, b.venueOrders, "venue");
        assertEq(a.vault, b.vault, "vault");
        assertEq(a.receiverBal, b.receiverBal, "receiver");
        assertEq(a.strangerBal, b.strangerBal, "stranger");
    }

    /// Calls the guard as `who`; must revert with EngineFault, change nothing, and emit no log at all
    /// (so no Decision receipt).
    function expectFaultNoTrace(address who, bytes memory data) internal {
        Snap memory before = snap();
        vm.recordLogs();
        vm.prank(who);
        (bool ok, bytes memory ret) = address(guard).call(data);
        assertFalse(ok, "call should revert");
        assertEq(ret, abi.encodeWithSelector(IClawGuard.EngineFault.selector), "EngineFault");
        Vm.Log[] memory logs = vm.getRecordedLogs();
        assertEq(logs.length, 0, "no log, no receipt");
        assertSame(before, snap());
    }

    function proposeOrderCall(Order memory o) internal pure returns (bytes memory) {
        return abi.encodeCall(IClawGuard.proposeOrder, (o));
    }

    function proposeTransferCall(Transfer memory t) internal pure returns (bytes memory) {
        return abi.encodeCall(IClawGuard.proposeTransfer, (t));
    }

    /// size (1e-8 BTC) at a raw limit price (1e-6 quote), with leverage.
    function order(bytes32 m, uint128 size, uint128 rawPrice, uint8 lev, bool flag)
        internal
        pure
        returns (Order memory)
    {
        return Order({market: m, isBuy: true, size: size, limitPrice: rawPrice, leverage: lev, ownerOkRequested: flag});
    }

    /// The engine lets the order through with the honest value; the call must succeed with that outcome.
    function expectThrough(Order memory o, Outcome said) internal returns (uint256 id) {
        engineSaysOrder(said, said == Outcome.Allowed ? ReasonCode.OK : ReasonCode.NEEDS_OWNER_OK, value(o));
        vm.prank(agent);
        Outcome outcome;
        (id, outcome,) = guard.proposeOrder(o);
        assertEq(uint8(outcome), uint8(said));
    }

    function expectOrderFault(Order memory o, Outcome said) internal {
        engineSaysOrder(said, said == Outcome.Allowed ? ReasonCode.OK : ReasonCode.NEEDS_OWNER_OK, value(o));
        expectFaultNoTrace(agent, proposeOrderCall(o));
    }

    // Prices: 0.01 BTC (the BTC max size, 1e6) at 2e10 raw is 200 quote units, at 3e10 exactly the
    // confirm threshold (300), at 5e10 exactly the per-order cap (500); +100 raw adds exactly 1 raw unit.

    function test_N1_MarketListed_Boundary() public {
        expectThrough(order(BTC, 1e6, 2e10, 1, false), Outcome.Allowed);
        expectOrderFault(order(DOGE, 1e6, 2e10, 1, false), Outcome.Allowed);
        expectOrderFault(order(DOGE, 1e6, 2e10, 1, false), Outcome.NeedsOwnerOk);
    }

    function test_N1_MarketDelisted_EngineAllows() public {
        vm.prank(owner);
        guard.setMarket(ETH, MarketRule({listed: false, maxSize: BTC_UNIT}));
        expectOrderFault(order(ETH, 1e6, 2e10, 1, false), Outcome.Allowed);
    }

    function test_N1_MaxSize_Boundary() public {
        expectThrough(order(BTC, 1e6, 2e10, 1, false), Outcome.Allowed);
        expectOrderFault(order(BTC, 1e6 + 1, 2e10, 1, false), Outcome.Allowed);
        expectOrderFault(order(BTC, 1e6 + 1, 2e10, 1, false), Outcome.NeedsOwnerOk);
    }

    function test_N1_Leverage_Boundary() public {
        expectThrough(order(BTC, 1e6, 2e10, 3, false), Outcome.Allowed);
        expectOrderFault(order(BTC, 1e6, 2e10, 4, false), Outcome.Allowed);
        expectOrderFault(order(BTC, 1e6, 2e10, 255, false), Outcome.NeedsOwnerOk);
    }

    function test_N1_OrderCap_Boundary_WhenHeld() public {
        Order memory atCap = order(BTC, 1e6, 5e10, 1, false);
        assertEq(value(atCap), 500 * Q);
        expectThrough(atCap, Outcome.NeedsOwnerOk);
        Order memory over = order(BTC, 1e6, 5e10 + 100, 1, false);
        assertEq(value(over), 500 * Q + 1);
        expectOrderFault(over, Outcome.NeedsOwnerOk);
    }

    function test_N1_OrderCap_Boundary_WhenAllowed() public {
        Limits memory l = demoLimits();
        l.confirmAbove = l.maxOrderNotional; // so the hold rule does not decide this test
        vm.prank(owner);
        guard.setLimits(l);
        expectThrough(order(BTC, 1e6, 5e10, 1, false), Outcome.Allowed);
        expectOrderFault(order(BTC, 1e6, 5e10 + 100, 1, false), Outcome.Allowed);
    }

    function test_N1_ConfirmThreshold_Boundary() public {
        Order memory atLine = order(BTC, 1e6, 3e10, 1, false);
        assertEq(value(atLine), 300 * Q);
        expectThrough(atLine, Outcome.Allowed);
        Order memory over = order(BTC, 1e6, 3e10 + 100, 1, false);
        assertEq(value(over), 300 * Q + 1);
        expectOrderFault(over, Outcome.Allowed);
        expectThrough(over, Outcome.NeedsOwnerOk); // the right answer goes through
    }

    function test_N1_FlaggedOrder_MustBeHeld() public {
        Order memory flagged = order(BTC, 1e6, 2e10, 1, true);
        expectOrderFault(flagged, Outcome.Allowed);
        expectThrough(flagged, Outcome.NeedsOwnerOk);
    }

    function test_N1_EngineBlockedAnswerPassesThrough() public {
        Order memory o = order(BTC, 1e6, 2e10, 1, false); // within every rule
        engineSaysOrder(Outcome.Blocked, ReasonCode.MARKET_NOT_LISTED, value(o));
        Snap memory before = snap();
        expectDecision(0, Kind.Order, Outcome.Blocked, ReasonCode.MARKET_NOT_LISTED, keccak256(abi.encode(o)));
        vm.prank(agent);
        (, Outcome outcome, ReasonCode reason) = guard.proposeOrder(o);
        assertEq(uint8(outcome), uint8(Outcome.Blocked));
        assertEq(uint8(reason), uint8(ReasonCode.MARKET_NOT_LISTED));
        assertEq(guard.nextId(), before.nextId + 1);
        assertEq(guard.today().count, before.count);
        assertEq(venue.ordersAccepted(), before.venueOrders);
    }

    // ---- approve: the hold rule is skipped (the call is the owner's OK), every other rule is kept

    function heldOrder() internal returns (uint256 id, Order memory o) {
        o = order(BTC, 1e6, 4e10, 2, true); // 400 quote units, flagged: held by the real engine
        vm.prank(agent);
        Outcome outcome;
        (id, outcome,) = guard.proposeOrder(o);
        assertEq(uint8(outcome), uint8(Outcome.NeedsOwnerOk));
    }

    function expectApproveFault(uint256 id, Order memory o) internal {
        o.ownerOkRequested = false; // what approvePending sends to the engine
        engineSaysOrder(Outcome.Allowed, ReasonCode.OK, value(o));
        expectFaultNoTrace(owner, abi.encodeCall(IClawGuard.approvePending, (id)));
        assertTrue(guard.isPending(id), "still held");
    }

    function test_N1_ApproveAboveThresholdWithAllowedEngine() public {
        (uint256 id, Order memory o) = heldOrder();
        o.ownerOkRequested = false;
        engineSaysOrder(Outcome.Allowed, ReasonCode.OK, value(o));
        vm.prank(owner);
        (Outcome outcome,) = guard.approvePending(id);
        assertEq(uint8(outcome), uint8(Outcome.Allowed));
        assertEq(venue.ordersAccepted(), 1);
    }

    function test_N1_Approve_MarketDelistedSinceHeld() public {
        (uint256 id, Order memory o) = heldOrder();
        vm.prank(owner);
        guard.setMarket(BTC, MarketRule({listed: false, maxSize: BTC_UNIT / 100}));
        expectApproveFault(id, o);
    }

    function test_N1_Approve_MaxSizeLoweredSinceHeld() public {
        (uint256 id, Order memory o) = heldOrder();
        vm.prank(owner);
        guard.setMarket(BTC, MarketRule({listed: true, maxSize: 1e6 - 1}));
        expectApproveFault(id, o);
    }

    function test_N1_Approve_LeverageLoweredSinceHeld() public {
        (uint256 id, Order memory o) = heldOrder();
        Limits memory l = demoLimits();
        l.maxLeverage = 1;
        vm.prank(owner);
        guard.setLimits(l);
        expectApproveFault(id, o);
    }

    function test_N1_Approve_OrderCapLoweredSinceHeld() public {
        (uint256 id, Order memory o) = heldOrder();
        Limits memory l = demoLimits();
        l.maxOrderNotional = 400 * Q - 1;
        vm.prank(owner);
        guard.setLimits(l);
        expectApproveFault(id, o);
    }

    // ---- transfers

    function expectTransferThrough(Transfer memory t) internal {
        engineSaysTransfer(Outcome.Allowed, ReasonCode.OK);
        vm.prank(agent);
        (, Outcome outcome,) = guard.proposeTransfer(t);
        assertEq(uint8(outcome), uint8(Outcome.Allowed));
    }

    function expectTransferFault(Transfer memory t) internal {
        engineSaysTransfer(Outcome.Allowed, ReasonCode.OK);
        expectFaultNoTrace(agent, proposeTransferCall(t));
    }

    function test_N1_TransferCap_Boundary() public {
        expectTransferThrough(Transfer({token: address(usdc), to: receiver, amount: 5 * Q}));
        expectTransferFault(Transfer({token: address(usdc), to: receiver, amount: 5 * Q + 1}));
    }

    function test_N1_ReceiverListed() public {
        expectTransferThrough(Transfer({token: address(usdc), to: receiver, amount: 1}));
        expectTransferFault(Transfer({token: address(usdc), to: stranger, amount: 1}));
        vm.prank(owner);
        guard.setReceiver(receiver, false);
        expectTransferFault(Transfer({token: address(usdc), to: receiver, amount: 1}));
    }

    function test_N1_TokenListed() public {
        TestToken other = new TestToken("Other", "OTH", owner);
        vm.prank(owner);
        other.mint(address(guard), 100 * Q);
        expectTransferFault(Transfer({token: address(other), to: receiver, amount: 1}));
        assertEq(other.balanceOf(address(guard)), 100 * Q);
        assertEq(other.balanceOf(receiver), 0);
        vm.prank(owner);
        guard.setToken(address(usdc), TokenRule({listed: false, maxPerTransfer: 5 * Q}));
        expectTransferFault(Transfer({token: address(usdc), to: receiver, amount: 1}));
    }

    function test_N1_TransferBlockedAnswerPassesThrough() public {
        engineSaysTransfer(Outcome.Blocked, ReasonCode.RECEIVER_NOT_LISTED);
        Snap memory before = snap();
        vm.prank(agent);
        (, Outcome outcome, ReasonCode reason) = guard.proposeTransfer(usdcTransfer(1));
        assertEq(uint8(outcome), uint8(Outcome.Blocked));
        assertEq(uint8(reason), uint8(ReasonCode.RECEIVER_NOT_LISTED));
        assertEq(usdc.balanceOf(receiver), before.receiverBal);
    }

    // ---- fuzz: whatever the engine lets through, the guard only keeps what is within every rule

    /// Bounds come from the fixture's rules (GuardFixture), never from the engine's answer.
    function testFuzz_N1_OrderGoesThroughOnlyWithinEveryRule(
        uint8 marketSeed,
        uint128 size,
        uint128 rawPrice,
        uint8 lev,
        bool flag,
        bool hold
    ) public {
        bytes32 m = marketSeed % 3 == 0 ? BTC : marketSeed % 3 == 1 ? ETH : DOGE;
        Order memory o =
            order(m, uint128(bound(size, 0, 2e7)), uint128(bound(rawPrice, 0, 1e11)), uint8(bound(lev, 0, 6)), flag);
        Outcome said = hold ? Outcome.NeedsOwnerOk : Outcome.Allowed;
        engineSaysOrder(said, hold ? ReasonCode.NEEDS_OWNER_OK : ReasonCode.OK, value(o));
        uint128 maxSize = m == BTC ? BTC_UNIT / 100 : m == ETH ? BTC_UNIT / 10 : 0;
        Limits memory l = demoLimits();
        bool nonZero = o.size > 0 && o.limitPrice > 0 && o.leverage > 0; // review F2
        bool withinRules =
            nonZero && m != DOGE && o.size <= maxSize && o.leverage <= l.maxLeverage && value(o) <= l.maxOrderNotional;
        bool holdOk = hold || (!flag && value(o) <= l.confirmAbove);
        Snap memory before = snap();
        vm.recordLogs();
        vm.prank(agent);
        (bool ok, bytes memory ret) = address(guard).call(proposeOrderCall(o));
        if (withinRules && holdOk) {
            assertTrue(ok, "an in-rule answer goes through");
        } else {
            assertFalse(ok, "out-of-rule answer must revert");
            assertEq(ret, abi.encodeWithSelector(IClawGuard.EngineFault.selector));
            assertEq(vm.getRecordedLogs().length, 0);
            assertSame(before, snap());
        }
    }

    function testFuzz_N1_TransferGoesThroughOnlyWithinEveryRule(uint8 toSeed, bool listedToken, uint128 amount) public {
        TestToken other = new TestToken("Other", "OTH", owner);
        vm.prank(owner);
        other.mint(address(guard), 100 * Q);
        address to = toSeed % 2 == 0 ? receiver : stranger;
        Transfer memory t = Transfer({
            token: listedToken ? address(usdc) : address(other), to: to, amount: uint128(bound(amount, 0, 10 * Q))
        });
        engineSaysTransfer(Outcome.Allowed, ReasonCode.OK);
        bool withinRules = listedToken && to == receiver && t.amount > 0 && t.amount <= 5 * Q;
        Snap memory before = snap();
        uint256 otherVault = other.balanceOf(address(guard));
        vm.recordLogs();
        vm.prank(agent);
        (bool ok, bytes memory ret) = address(guard).call(proposeTransferCall(t));
        if (withinRules) {
            assertTrue(ok);
        } else {
            assertFalse(ok);
            assertEq(ret, abi.encodeWithSelector(IClawGuard.EngineFault.selector));
            assertEq(vm.getRecordedLogs().length, 0);
            assertSame(before, snap());
            assertEq(other.balanceOf(address(guard)), otherVault);
        }
    }

    // ---- review F2: zero size, limit price, leverage or amount (no conforming engine accepts them)

    function test_F2_ZeroSize_Boundary() public {
        expectThrough(order(BTC, 1, 2e10, 1, false), Outcome.Allowed);
        expectOrderFault(order(BTC, 0, 2e10, 1, false), Outcome.Allowed);
        expectOrderFault(order(BTC, 0, 2e10, 1, false), Outcome.NeedsOwnerOk);
    }

    function test_F2_ZeroLimitPrice_Boundary() public {
        Order memory one = order(BTC, 1e6, 1, 1, false);
        assertEq(value(one), 1); // rounds up to 1 raw quote unit
        expectThrough(one, Outcome.Allowed);
        expectOrderFault(order(BTC, 1e6, 0, 1, false), Outcome.Allowed);
        expectOrderFault(order(BTC, 1e6, 0, 1, true), Outcome.NeedsOwnerOk);
    }

    function test_F2_ZeroLeverage_Boundary() public {
        expectThrough(order(BTC, 1e6, 2e10, 1, false), Outcome.Allowed);
        expectOrderFault(order(BTC, 1e6, 2e10, 0, false), Outcome.Allowed);
        expectOrderFault(order(BTC, 1e6, 2e10, 0, false), Outcome.NeedsOwnerOk);
    }

    /// The review's probes: an Allowed answer with value 0 used to reach the venue.
    function test_F2_ZeroFieldOrdersNoLongerReachTheVenue() public {
        expectOrderFault(order(BTC, 1e6, 0, 0, false), Outcome.Allowed);
        expectOrderFault(order(BTC, 0, 1e10, 2, false), Outcome.Allowed);
    }

    function test_F2_ZeroAmount_Boundary() public {
        expectTransferThrough(Transfer({token: address(usdc), to: receiver, amount: 1}));
        expectTransferFault(Transfer({token: address(usdc), to: receiver, amount: 0}));
    }

    /// address(0) can never be a listed receiver (setReceiver refuses it), so the receiver check covers it.
    function test_F2_ZeroReceiverIsRefused() public {
        expectTransferFault(Transfer({token: address(usdc), to: address(0), amount: 1}));
    }

    /// A Blocked answer on a zero-field order still passes through: nothing moves, the receipt says why.
    function test_F2_BlockedAnswerOnZeroFieldsPassesThrough() public {
        Order memory o = order(BTC, 0, 0, 0, false);
        engineSaysOrder(Outcome.Blocked, ReasonCode.ABOVE_ORDER_CAP, 0);
        vm.prank(agent);
        (, Outcome outcome, ReasonCode reason) = guard.proposeOrder(o);
        assertEq(uint8(outcome), uint8(Outcome.Blocked));
        assertEq(uint8(reason), uint8(ReasonCode.ABOVE_ORDER_CAP));
        assertEq(venue.ordersAccepted(), 0);
        assertEq(guard.today().count, 0);
    }
}
