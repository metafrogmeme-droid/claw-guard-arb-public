// SPDX-License-Identifier: MIT
// Written with AI help. PolicyEngineSol: one pass and one fail (at the boundary) per rule, the rule
// order, invalid input, fuzz tests per limit, and a differential fuzz test against an independent
// reference model (all failing rules first, then the highest-priority one).
pragma solidity 0.8.39;

import {Test} from "forge-std/Test.sol";
import {IPolicyEngine} from "../src/IPolicyEngine.sol";
import {PolicyEngineSol} from "../src/PolicyEngineSol.sol";
import {
    Context,
    DayState,
    Limits,
    MarketRule,
    Order,
    Outcome,
    ReasonCode,
    TokenRule,
    Transfer
} from "../src/ClawGuardTypes.sol";

contract PolicyEngineSolTest is Test {
    PolicyEngineSol internal engine;

    uint64 internal constant T0 = 1_800_000_000;
    uint128 internal constant Q = 1e6; // one quote unit
    uint128 internal constant BTC = 1e8; // one BTC in size units
    address internal constant RECEIVER = address(0x1111111111111111111111111111111111111111);
    address internal constant TOKEN = address(0xC0FFEE);
    bytes32 internal constant BTC_MARKET = "BTC";
    bytes32 internal constant DOGE_MARKET = "DOGE";

    function setUp() public {
        engine = new PolicyEngineSol();
    }

    // ---------------------------------------------------------------- fixtures (demo rules)

    function _limits() internal pure returns (Limits memory) {
        return Limits({
            maxOrderNotional: 500 * Q,
            dailyCap: 1200 * Q,
            maxOrdersPerDay: 10,
            maxLeverage: 3,
            expiresAt: T0 + 7 days,
            confirmAbove: 300 * Q
        });
    }

    function _btc() internal pure returns (MarketRule memory) {
        return MarketRule({listed: true, maxSize: BTC / 100}); // 0.01 BTC
    }

    function _ctx() internal pure returns (Context memory) {
        return Context({paused: false, timestamp: T0, today: DayState({spent: 0, count: 0})});
    }

    /// 0.005 BTC at 50,000 = 250 quote units, 2x.
    function _order() internal pure returns (Order memory) {
        return Order({
            market: BTC_MARKET,
            isBuy: true,
            size: BTC / 200,
            limitPrice: 50_000 * Q,
            leverage: 2,
            ownerOkRequested: false
        });
    }

    function _usdc() internal pure returns (TokenRule memory) {
        return TokenRule({listed: true, maxPerTransfer: 5 * Q});
    }

    function _transfer() internal pure returns (Transfer memory) {
        return Transfer({token: TOKEN, to: RECEIVER, amount: 3 * Q});
    }

    function _check(Order memory o, MarketRule memory m, Limits memory l, Context memory c)
        internal
        view
        returns (Outcome outcome, ReasonCode reason, uint256 notional)
    {
        return engine.checkOrder(o, m, l, c);
    }

    function _assertOrder(Order memory o, MarketRule memory m, Limits memory l, Context memory c, ReasonCode want)
        internal
        view
    {
        (Outcome outcome, ReasonCode reason,) = _check(o, m, l, c);
        assertEq(uint8(reason), uint8(want), "reason");
        Outcome wantOutcome = want == ReasonCode.OK
            ? Outcome.Allowed
            : want == ReasonCode.NEEDS_OWNER_OK ? Outcome.NeedsOwnerOk : Outcome.Blocked;
        assertEq(uint8(outcome), uint8(wantOutcome), "outcome");
    }

    function _assertTransfer(
        Transfer memory t,
        TokenRule memory tk,
        bool listed,
        Limits memory l,
        Context memory c,
        ReasonCode want
    ) internal view {
        (Outcome outcome, ReasonCode reason) = engine.checkTransfer(t, tk, listed, l, c);
        assertEq(uint8(reason), uint8(want), "reason");
        assertEq(uint8(outcome), uint8(want == ReasonCode.OK ? Outcome.Allowed : Outcome.Blocked), "outcome");
    }

    // ---------------------------------------------------------------- orders: one pass, one fail per rule

    function test_Order_AllowedWithinLimits() public view {
        (Outcome outcome, ReasonCode reason, uint256 notional) = _check(_order(), _btc(), _limits(), _ctx());
        assertEq(uint8(outcome), uint8(Outcome.Allowed));
        assertEq(uint8(reason), uint8(ReasonCode.OK));
        assertEq(notional, 250 * Q);
    }

    function test_Order_Paused() public view {
        Context memory c = _ctx();
        c.paused = true;
        _assertOrder(_order(), _btc(), _limits(), c, ReasonCode.PAUSED);
    }

    function test_Order_ExpiryBoundary() public view {
        Context memory c = _ctx();
        c.timestamp = _limits().expiresAt;
        _assertOrder(_order(), _btc(), _limits(), c, ReasonCode.OK);
        c.timestamp += 1;
        _assertOrder(_order(), _btc(), _limits(), c, ReasonCode.RULES_EXPIRED);
    }

    function test_Order_MarketNotListed() public view {
        MarketRule memory m = _btc();
        m.listed = false;
        Order memory o = _order();
        o.market = DOGE_MARKET;
        _assertOrder(o, m, _limits(), _ctx(), ReasonCode.MARKET_NOT_LISTED);
    }

    function test_Order_LeverageBoundary() public view {
        Order memory o = _order();
        o.leverage = 3;
        _assertOrder(o, _btc(), _limits(), _ctx(), ReasonCode.OK);
        o.leverage = 4;
        _assertOrder(o, _btc(), _limits(), _ctx(), ReasonCode.LEVERAGE_ABOVE_LIMIT);
        o.leverage = 50;
        _assertOrder(o, _btc(), _limits(), _ctx(), ReasonCode.LEVERAGE_ABOVE_LIMIT);
    }

    function test_Order_MarketMaxSizeBoundary() public view {
        Order memory o = _order();
        o.limitPrice = 1 * Q; // keep the notional tiny: only the size rule is in play
        o.size = _btc().maxSize;
        _assertOrder(o, _btc(), _limits(), _ctx(), ReasonCode.OK);
        o.size += 1;
        _assertOrder(o, _btc(), _limits(), _ctx(), ReasonCode.ABOVE_ORDER_CAP);
    }

    function test_Order_NotionalCapBoundary() public view {
        Limits memory l = _limits();
        l.confirmAbove = type(uint128).max;
        Order memory o = _order();
        o.size = BTC / 100; // 0.01 BTC
        o.limitPrice = 50_000 * Q; // = 500 exactly
        _assertOrder(o, _btc(), l, _ctx(), ReasonCode.OK);
        o.limitPrice += 1; // 500.000001 × 0.01, rounds up above 500
        _assertOrder(o, _btc(), l, _ctx(), ReasonCode.ABOVE_ORDER_CAP);
    }

    function test_Order_NotionalRoundsUp() public view {
        Order memory o = _order();
        o.size = 1; // 1e-8 BTC
        o.limitPrice = 1; // 1e-6 quote: product 1, notional ceil(1 / 1e8) = 1
        (,, uint256 notional) = _check(o, _btc(), _limits(), _ctx());
        assertEq(notional, 1);
        o.size = BTC;
        o.limitPrice = 3;
        (,, notional) = _check(o, MarketRule({listed: true, maxSize: BTC}), _limits(), _ctx());
        assertEq(notional, 3);
    }

    function test_Order_OrdersPerDayBoundary() public view {
        Context memory c = _ctx();
        c.today.count = 9;
        _assertOrder(_order(), _btc(), _limits(), c, ReasonCode.OK);
        c.today.count = 10;
        _assertOrder(_order(), _btc(), _limits(), c, ReasonCode.TOO_MANY_ORDERS_TODAY);
    }

    function test_Order_DailyCapBoundary() public view {
        Context memory c = _ctx();
        c.today.spent = 950 * Q; // + 250 = 1200, exactly the cap
        _assertOrder(_order(), _btc(), _limits(), c, ReasonCode.OK);
        c.today.spent += 1;
        _assertOrder(_order(), _btc(), _limits(), c, ReasonCode.ABOVE_DAILY_CAP);
    }

    function test_Order_ConfirmThresholdBoundary() public view {
        Order memory o = _order();
        o.size = BTC / 200; // 0.005 BTC
        o.limitPrice = 60_000 * Q; // = 300 exactly: no OK needed
        _assertOrder(o, _btc(), _limits(), _ctx(), ReasonCode.OK);
        o.limitPrice += 1;
        _assertOrder(o, _btc(), _limits(), _ctx(), ReasonCode.NEEDS_OWNER_OK);
    }

    function test_Order_AgentCanAskForOwnerOk() public view {
        Order memory o = _order();
        o.ownerOkRequested = true;
        _assertOrder(o, _btc(), _limits(), _ctx(), ReasonCode.NEEDS_OWNER_OK);
    }

    function test_Order_AskingForOwnerOkNeverBypassesARule() public view {
        Order memory o = _order();
        o.ownerOkRequested = true;
        o.leverage = 50;
        _assertOrder(o, _btc(), _limits(), _ctx(), ReasonCode.LEVERAGE_ABOVE_LIMIT);
    }

    function test_Order_DailyCapBeatsOwnerOk() public view {
        Order memory o = _order();
        o.limitPrice = 90_000 * Q; // 450: above the confirm threshold
        Context memory c = _ctx();
        c.today.spent = 800 * Q; // 800 + 450 > 1200
        _assertOrder(o, _btc(), _limits(), c, ReasonCode.ABOVE_DAILY_CAP);
    }

    /// Every rule fails at first; fixing them one at a time walks the documented order.
    function test_Order_FirstFailureWinsInDocumentedOrder() public view {
        Order memory o = _order();
        o.ownerOkRequested = true;
        o.leverage = 50;
        o.size = BTC; // above max size and notional cap
        MarketRule memory m = _btc();
        m.listed = false;
        Limits memory l = _limits();
        Context memory c =
            Context({paused: true, timestamp: l.expiresAt + 1, today: DayState({spent: 1200 * Q, count: 10})});

        _assertOrder(o, m, l, c, ReasonCode.PAUSED);
        c.paused = false;
        _assertOrder(o, m, l, c, ReasonCode.RULES_EXPIRED);
        c.timestamp = T0;
        _assertOrder(o, m, l, c, ReasonCode.MARKET_NOT_LISTED);
        m.listed = true;
        _assertOrder(o, m, l, c, ReasonCode.LEVERAGE_ABOVE_LIMIT);
        o.leverage = 1;
        _assertOrder(o, m, l, c, ReasonCode.ABOVE_ORDER_CAP);
        o.size = BTC / 200;
        _assertOrder(o, m, l, c, ReasonCode.TOO_MANY_ORDERS_TODAY);
        c.today.count = 0;
        _assertOrder(o, m, l, c, ReasonCode.ABOVE_DAILY_CAP);
        c.today.spent = 0;
        _assertOrder(o, m, l, c, ReasonCode.NEEDS_OWNER_OK);
        o.ownerOkRequested = false;
        _assertOrder(o, m, l, c, ReasonCode.OK);
    }

    function test_RevertWhen_OrderIsInvalid() public {
        Order memory o = _order();
        o.size = 0;
        vm.expectRevert(IPolicyEngine.InvalidProposal.selector);
        engine.checkOrder(o, _btc(), _limits(), _ctx());
        o = _order();
        o.limitPrice = 0;
        vm.expectRevert(IPolicyEngine.InvalidProposal.selector);
        engine.checkOrder(o, _btc(), _limits(), _ctx());
        o = _order();
        o.leverage = 0;
        vm.expectRevert(IPolicyEngine.InvalidProposal.selector);
        engine.checkOrder(o, _btc(), _limits(), _ctx());
    }

    // ---------------------------------------------------------------- transfers: one pass, one fail per rule

    function test_Transfer_AllowedWithinLimits() public view {
        _assertTransfer(_transfer(), _usdc(), true, _limits(), _ctx(), ReasonCode.OK);
    }

    function test_Transfer_Paused() public view {
        Context memory c = _ctx();
        c.paused = true;
        _assertTransfer(_transfer(), _usdc(), true, _limits(), c, ReasonCode.PAUSED);
    }

    function test_Transfer_ExpiryBoundary() public view {
        Context memory c = _ctx();
        c.timestamp = _limits().expiresAt;
        _assertTransfer(_transfer(), _usdc(), true, _limits(), c, ReasonCode.OK);
        c.timestamp += 1;
        _assertTransfer(_transfer(), _usdc(), true, _limits(), c, ReasonCode.RULES_EXPIRED);
    }

    function test_Transfer_TokenNotListed() public view {
        TokenRule memory tk = _usdc();
        tk.listed = false;
        _assertTransfer(_transfer(), tk, true, _limits(), _ctx(), ReasonCode.TOKEN_NOT_LISTED);
    }

    function test_Transfer_ReceiverNotListed() public view {
        _assertTransfer(_transfer(), _usdc(), false, _limits(), _ctx(), ReasonCode.RECEIVER_NOT_LISTED);
    }

    function test_Transfer_CapBoundary() public view {
        Transfer memory t = _transfer();
        t.amount = 5 * Q;
        _assertTransfer(t, _usdc(), true, _limits(), _ctx(), ReasonCode.OK);
        t.amount += 1;
        _assertTransfer(t, _usdc(), true, _limits(), _ctx(), ReasonCode.ABOVE_TRANSFER_CAP);
    }

    function test_Transfer_CountsAgainstOrdersPerDay() public view {
        Context memory c = _ctx();
        c.today.count = 9;
        _assertTransfer(_transfer(), _usdc(), true, _limits(), c, ReasonCode.OK);
        c.today.count = 10;
        _assertTransfer(_transfer(), _usdc(), true, _limits(), c, ReasonCode.TOO_MANY_ORDERS_TODAY);
    }

    function test_Transfer_SharesTheDailyCap() public view {
        Context memory c = _ctx();
        c.today.spent = 1197 * Q; // + 3 = 1200
        _assertTransfer(_transfer(), _usdc(), true, _limits(), c, ReasonCode.OK);
        c.today.spent += 1;
        _assertTransfer(_transfer(), _usdc(), true, _limits(), c, ReasonCode.ABOVE_DAILY_CAP);
    }

    function test_Transfer_FirstFailureWinsInDocumentedOrder() public view {
        Transfer memory t = _transfer();
        t.amount = 100 * Q;
        TokenRule memory tk = _usdc();
        tk.listed = false;
        bool listed = false;
        Limits memory l = _limits();
        Context memory c =
            Context({paused: true, timestamp: l.expiresAt + 1, today: DayState({spent: 1200 * Q, count: 10})});

        _assertTransfer(t, tk, listed, l, c, ReasonCode.PAUSED);
        c.paused = false;
        _assertTransfer(t, tk, listed, l, c, ReasonCode.RULES_EXPIRED);
        c.timestamp = T0;
        _assertTransfer(t, tk, listed, l, c, ReasonCode.TOKEN_NOT_LISTED);
        tk.listed = true;
        _assertTransfer(t, tk, listed, l, c, ReasonCode.RECEIVER_NOT_LISTED);
        listed = true;
        _assertTransfer(t, tk, listed, l, c, ReasonCode.ABOVE_TRANSFER_CAP);
        t.amount = 1 * Q;
        _assertTransfer(t, tk, listed, l, c, ReasonCode.TOO_MANY_ORDERS_TODAY);
        c.today.count = 0;
        _assertTransfer(t, tk, listed, l, c, ReasonCode.ABOVE_DAILY_CAP);
        c.today.spent = 0;
        _assertTransfer(t, tk, listed, l, c, ReasonCode.OK);
    }

    function test_RevertWhen_TransferIsInvalid() public {
        Transfer memory t = _transfer();
        t.amount = 0;
        vm.expectRevert(IPolicyEngine.InvalidProposal.selector);
        engine.checkTransfer(t, _usdc(), true, _limits(), _ctx());
        t = _transfer();
        t.to = address(0);
        vm.expectRevert(IPolicyEngine.InvalidProposal.selector);
        engine.checkTransfer(t, _usdc(), true, _limits(), _ctx());
    }

    // ---------------------------------------------------------------- fuzz: one per limit (10,000 runs)

    /// Per-order cap: with every other rule passing, blocked exactly when notional > cap.
    function testFuzz_PerOrderCap(uint128 size, uint128 price, uint128 cap) public view {
        size = uint128(bound(size, 1, 1e12)); // up to 10,000 BTC
        price = uint128(bound(price, 1, 1e15)); // up to 1e9 quote
        Limits memory l = _limits();
        l.maxOrderNotional = cap;
        l.dailyCap = type(uint128).max;
        l.confirmAbove = type(uint128).max;
        Order memory o = _order();
        o.size = size;
        o.limitPrice = price;
        (Outcome outcome, ReasonCode reason, uint256 notional) =
            _check(o, MarketRule({listed: true, maxSize: type(uint128).max}), l, _ctx());
        assertEq(notional, _ceilNotional(size, price));
        if (notional > cap) {
            assertEq(uint8(reason), uint8(ReasonCode.ABOVE_ORDER_CAP));
            assertEq(uint8(outcome), uint8(Outcome.Blocked));
        } else {
            assertEq(uint8(reason), uint8(ReasonCode.OK));
        }
    }

    /// Daily cap: blocked exactly when spent + notional > cap.
    function testFuzz_DailyCap(uint128 spent, uint128 size, uint128 cap) public view {
        size = uint128(bound(size, 1, 1e12));
        Limits memory l = _limits();
        l.dailyCap = cap;
        l.maxOrderNotional = type(uint128).max;
        l.confirmAbove = type(uint128).max;
        Order memory o = _order();
        o.size = size;
        Context memory c = _ctx();
        c.today.spent = spent;
        (, ReasonCode reason, uint256 notional) =
            _check(o, MarketRule({listed: true, maxSize: type(uint128).max}), l, c);
        bool over = uint256(spent) + notional > cap;
        assertEq(uint8(reason), uint8(over ? ReasonCode.ABOVE_DAILY_CAP : ReasonCode.OK));
    }

    /// Orders per day: blocked exactly when today's count >= the limit.
    function testFuzz_OrdersPerDay(uint32 count, uint32 maxPerDay) public view {
        Limits memory l = _limits();
        l.maxOrdersPerDay = maxPerDay;
        l.dailyCap = type(uint128).max;
        Context memory c = _ctx();
        c.today.count = count;
        _assertOrder(_order(), _btc(), l, c, count >= maxPerDay ? ReasonCode.TOO_MANY_ORDERS_TODAY : ReasonCode.OK);
        _assertTransfer(
            _transfer(), _usdc(), true, l, c, count >= maxPerDay ? ReasonCode.TOO_MANY_ORDERS_TODAY : ReasonCode.OK
        );
    }

    /// Leverage: blocked exactly when leverage > the limit.
    function testFuzz_Leverage(uint8 leverage, uint8 maxLeverage) public view {
        leverage = uint8(bound(leverage, 1, type(uint8).max));
        Limits memory l = _limits();
        l.maxLeverage = maxLeverage;
        Order memory o = _order();
        o.leverage = leverage;
        _assertOrder(o, _btc(), l, _ctx(), leverage > maxLeverage ? ReasonCode.LEVERAGE_ABOVE_LIMIT : ReasonCode.OK);
    }

    /// Transfer cap: blocked exactly when amount > the token's cap.
    function testFuzz_TransferCap(uint128 amount, uint128 maxPerTransfer) public view {
        amount = uint128(bound(amount, 1, type(uint128).max));
        Limits memory l = _limits();
        l.dailyCap = type(uint128).max;
        Transfer memory t = _transfer();
        t.amount = amount;
        _assertTransfer(
            t,
            TokenRule({listed: true, maxPerTransfer: maxPerTransfer}),
            true,
            l,
            _ctx(),
            amount > maxPerTransfer ? ReasonCode.ABOVE_TRANSFER_CAP : ReasonCode.OK
        );
    }

    // ---------------------------------------------------------------- rounding at the cap boundaries (Q17)

    /// One 1e-14 quote unit over the cap still rounds up to cap + 1 and is blocked.
    function test_Order_TinyFractionOverTheCapIsBlocked() public view {
        Limits memory l = _limits();
        l.confirmAbove = type(uint128).max;
        Order memory o = _order();
        // size × price = 500e6 × 1e8 + 1: notional is 500.00000000000001 before rounding.
        o.size = 50_000_000_000_000_001; // 500,000,000.00000001 base units (the market allows any size)
        o.limitPrice = 1; // 1e-6 quote per unit
        MarketRule memory m = MarketRule({listed: true, maxSize: type(uint128).max});
        (, ReasonCode reason, uint256 notional) = _check(o, m, l, _ctx());
        assertEq(notional, 500 * Q + 1);
        assertEq(uint8(reason), uint8(ReasonCode.ABOVE_ORDER_CAP));
        o.size -= 1; // exactly 500
        (, reason, notional) = _check(o, m, l, _ctx());
        assertEq(notional, 500 * Q);
        assertEq(uint8(reason), uint8(ReasonCode.OK));
    }

    /// Per-order cap with sizes picked around the cap: whenever the exact (unrounded) value is above
    /// the cap the order is blocked, and an exact value at or under the cap is never over-blocked by
    /// more than the rounding unit.
    function testFuzz_RoundingAtThePerOrderCap(uint128 cap, uint128 price, uint8 offset) public view {
        cap = uint128(bound(cap, 1, 1e12)); // up to 1,000,000 quote units
        price = uint128(bound(price, 1, 1e12));
        uint256 sizeAtCap = (uint256(cap) * 1e8) / price; // largest size whose exact value <= cap
        uint256 size = sizeAtCap + (offset % 3); // at, one above, two above
        vm.assume(size > 0 && size <= type(uint128).max);
        Limits memory l = _limits();
        l.maxOrderNotional = cap;
        l.dailyCap = type(uint128).max;
        l.confirmAbove = type(uint128).max;
        Order memory o = _order();
        // casting to uint128 cannot truncate: vm.assume above keeps size <= type(uint128).max
        // forge-lint: disable-next-line(unsafe-typecast)
        o.size = uint128(size);
        o.limitPrice = price;
        (, ReasonCode reason, uint256 notional) =
            _check(o, MarketRule({listed: true, maxSize: type(uint128).max}), l, _ctx());
        uint256 exact = size * price; // value × 1e8
        if (exact > uint256(cap) * 1e8) {
            assertEq(uint8(reason), uint8(ReasonCode.ABOVE_ORDER_CAP), "exact value over the cap must block");
        }
        if (reason == ReasonCode.OK) assertLe(exact, uint256(cap) * 1e8, "allowed means the exact value fits");
        assertGe(notional * 1e8, exact, "rounding never goes down");
        assertLt(notional * 1e8 - exact, 1e8, "rounding adds less than one unit");
    }

    /// Daily cap with an order sized to land just around the remaining room.
    function testFuzz_RoundingAtTheDailyCap(uint128 spent, uint128 price, uint8 offset) public view {
        uint128 dailyCap = 1200 * Q;
        spent = uint128(bound(spent, 0, dailyCap - 1));
        price = uint128(bound(price, 1, 1e12));
        uint256 room = dailyCap - spent;
        uint256 size = (room * 1e8) / price + (offset % 3);
        vm.assume(size > 0 && size <= type(uint128).max);
        Limits memory l = _limits();
        l.maxOrderNotional = type(uint128).max;
        l.confirmAbove = type(uint128).max;
        Order memory o = _order();
        // casting to uint128 cannot truncate: vm.assume above keeps size <= type(uint128).max
        // forge-lint: disable-next-line(unsafe-typecast)
        o.size = uint128(size);
        o.limitPrice = price;
        Context memory c = _ctx();
        c.today.spent = spent;
        (, ReasonCode reason,) = _check(o, MarketRule({listed: true, maxSize: type(uint128).max}), l, c);
        uint256 exact = size * price;
        if (uint256(spent) * 1e8 + exact > uint256(dailyCap) * 1e8) {
            assertEq(uint8(reason), uint8(ReasonCode.ABOVE_DAILY_CAP), "exact total over the cap must block");
        }
        if (reason == ReasonCode.OK) assertLe(uint256(spent) * 1e8 + exact, uint256(dailyCap) * 1e8);
    }

    // ---------------------------------------------------------------- differential: engine vs reference model

    struct Fuzzed {
        bool paused;
        bool listed;
        bool okRequested;
        uint8 leverage;
        uint8 maxLeverage;
        uint32 count;
        uint32 maxCount;
        uint64 timestamp;
        uint64 expiresAt;
        uint128 size;
        uint128 price;
        uint128 maxSize;
        uint128 orderCap;
        uint128 dailyCap;
        uint128 spent;
        uint128 confirmAbove;
    }

    /// Random inputs in ranges where every rule can go either way; the engine must match the model.
    function testFuzz_OrderMatchesReferenceModel(Fuzzed memory f) public view {
        Order memory o = Order({
            market: BTC_MARKET,
            isBuy: f.paused,
            size: uint128(bound(f.size, 1, 1e10)),
            limitPrice: uint128(bound(f.price, 1, 1e12)),
            leverage: uint8(bound(f.leverage, 1, 60)),
            ownerOkRequested: f.okRequested
        });
        MarketRule memory m = MarketRule({listed: f.listed, maxSize: uint128(bound(f.maxSize, 0, 1e10))});
        Limits memory l = Limits({
            maxOrderNotional: uint128(bound(f.orderCap, 0, 1e14)),
            dailyCap: uint128(bound(f.dailyCap, 0, 2e14)),
            maxOrdersPerDay: uint32(bound(f.maxCount, 0, 20)),
            maxLeverage: uint8(bound(f.maxLeverage, 0, 60)),
            expiresAt: uint64(bound(f.expiresAt, T0 - 10, T0 + 10)),
            confirmAbove: uint128(bound(f.confirmAbove, 0, 1e14))
        });
        Context memory c = Context({
            paused: f.paused && f.leverage % 4 == 0, // paused in about 1 of 8 runs
            timestamp: uint64(bound(f.timestamp, T0 - 10, T0 + 10)),
            today: DayState({spent: uint128(bound(f.spent, 0, 2e14)), count: uint32(bound(f.count, 0, 20))})
        });
        (Outcome outcome, ReasonCode reason, uint256 notional) = _check(o, m, l, c);
        (Outcome wantOutcome, ReasonCode wantReason) = _modelOrder(o, m, l, c);
        assertEq(uint8(reason), uint8(wantReason), "reason vs model");
        assertEq(uint8(outcome), uint8(wantOutcome), "outcome vs model");
        assertEq(notional, _ceilNotional(o.size, o.limitPrice), "notional");
        // Property: anything not blocked is within every limit.
        if (outcome != Outcome.Blocked) {
            assertFalse(c.paused);
            assertLe(c.timestamp, l.expiresAt);
            assertTrue(m.listed);
            assertLe(o.leverage, l.maxLeverage);
            assertLe(o.size, m.maxSize);
            assertLe(notional, l.maxOrderNotional);
            assertLt(c.today.count, l.maxOrdersPerDay);
            assertLe(uint256(c.today.spent) + notional, l.dailyCap);
        }
    }

    /// Reference model: collect every failing rule, then report the one with the highest priority.
    function _modelOrder(Order memory o, MarketRule memory m, Limits memory l, Context memory c)
        internal
        pure
        returns (Outcome, ReasonCode)
    {
        uint256 n = _ceilNotional(o.size, o.limitPrice);
        bool[8] memory fails = [
            c.paused,
            c.timestamp > l.expiresAt,
            !m.listed,
            o.leverage > l.maxLeverage,
            o.size > m.maxSize || n > l.maxOrderNotional,
            c.today.count >= l.maxOrdersPerDay,
            uint256(c.today.spent) + n > l.dailyCap,
            o.ownerOkRequested || n > l.confirmAbove
        ];
        ReasonCode[8] memory codes = [
            ReasonCode.PAUSED,
            ReasonCode.RULES_EXPIRED,
            ReasonCode.MARKET_NOT_LISTED,
            ReasonCode.LEVERAGE_ABOVE_LIMIT,
            ReasonCode.ABOVE_ORDER_CAP,
            ReasonCode.TOO_MANY_ORDERS_TODAY,
            ReasonCode.ABOVE_DAILY_CAP,
            ReasonCode.NEEDS_OWNER_OK
        ];
        for (uint256 i = 0; i < 8; i++) {
            if (fails[i]) return (i == 7 ? Outcome.NeedsOwnerOk : Outcome.Blocked, codes[i]);
        }
        return (Outcome.Allowed, ReasonCode.OK);
    }

    function _ceilNotional(uint256 size, uint256 price) internal pure returns (uint256) {
        uint256 product = size * price;
        return product / 1e8 + (product % 1e8 == 0 ? 0 : 1);
    }
}
