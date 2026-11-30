// SPDX-License-Identifier: MIT
// Stateful invariants with a non-conforming engine (docs/AUDIT.md R1, R2, R11; owner decision U11):
// before every action the engine's answer is replaced with a random one (vm.mockCall), and about a
// third of the time the real PolicyEngineSol answers. Whatever the engine says, the guard keeps the
// daily cap, the daily count, pause and expiry, and the venue and the vault move only for what the
// guard itself counted. U16 (docs/AUDIT.md N1): nothing gets through or is held outside the owner's
// per-proposal rules; the handler checks that against the rules stored in the guard, never against
// the engine's answer.
pragma solidity 0.8.39;

import {CommonBase} from "forge-std/Base.sol";
import {StdCheats} from "forge-std/StdCheats.sol";
import {StdUtils} from "forge-std/StdUtils.sol";
import {GuardFixture} from "../helpers/GuardFixture.sol";
import {ClawGuard} from "../../src/ClawGuard.sol";
import {IPolicyEngine} from "../../src/IPolicyEngine.sol";
import {MockPerpVenue} from "../../src/MockPerpVenue.sol";
import {TestToken} from "../../src/TestToken.sol";
import {
    DayState,
    Limits,
    MarketRule,
    Order,
    Outcome,
    ReasonCode,
    TokenRule,
    Transfer
} from "../../src/ClawGuardTypes.sol";

contract LyingEngineHandler is CommonBase, StdCheats, StdUtils {
    ClawGuard internal immutable GUARD;
    TestToken internal immutable USDC;
    address internal immutable ENGINE;
    address internal immutable OWNER;
    address internal immutable AGENT;
    address internal immutable GUARDIAN;
    address internal immutable RECEIVER;
    bytes32 internal constant BTC = "BTC";
    bytes32 internal constant ETH = "ETH";
    bytes32 internal constant DOGE = "DOGE"; // not listed
    address internal constant STRANGER = address(0xBEEF); // not a listed receiver
    uint256 internal constant OTHER_FUNDING = 1000e6;
    /// A 6-decimal token the guard holds but the owner never listed.
    TestToken public immutable OTHER;

    uint256[] internal held;
    /// Allowed outcomes the guard returned while it was paused or its rules had expired: must stay 0.
    uint256 public ghostAllowedWhileStopped;
    uint256 public ghostTransferred;
    uint256 public allowedSeen; // to check the run reaches the allowed paths
    /// True value and number of what the guard allowed, per UTC day, worked out here, not read
    /// from the guard (so an engine that understates a value cannot hide it).
    mapping(uint256 day => uint256 spend) public ghostSpent;
    mapping(uint256 day => uint256 n) public ghostCount;
    /// Orders sent to the venue, or held, although they break one of the owner's per-order rules.
    uint256 public ghostOrdersOutsideRules;
    /// Orders the guard allowed (propose or approve), each checked above: the venue must see exactly these.
    uint256 public ghostVenueOrders;
    /// Transfers paid although they break one of the owner's per-transfer rules.
    uint256 public ghostTransfersOutsideRules;

    constructor(
        ClawGuard guard,
        TestToken usdc,
        address engine,
        address owner,
        address agent,
        address guardian,
        address receiver
    ) {
        GUARD = guard;
        USDC = usdc;
        ENGINE = engine;
        OWNER = owner;
        AGENT = agent;
        GUARDIAN = guardian;
        RECEIVER = receiver;
        OTHER = new TestToken("Other", "OTH", address(this));
        OTHER.mint(address(guard), OTHER_FUNDING);
    }

    /// The owner's per-order rules as stored in the guard (the handler never changes them).
    /// `holdRule`: on propose an Allowed order must also be unflagged and at or under the threshold.
    function _orderWithinRules(Order memory o, bool holdRule) internal view returns (bool) {
        MarketRule memory m = GUARD.market(o.market);
        Limits memory l = GUARD.limits();
        uint256 v = _value(o);
        if (o.size == 0 || o.limitPrice == 0 || o.leverage == 0) return false; // review F2
        if (!m.listed || o.size > m.maxSize || o.leverage > l.maxLeverage || v > l.maxOrderNotional) return false;
        return !holdRule || (!o.ownerOkRequested && v <= l.confirmAbove);
    }

    function _transferWithinRules(Transfer memory t) internal view returns (bool) {
        TokenRule memory r = GUARD.token(t.token);
        return t.amount > 0 && r.listed && GUARD.isReceiver(t.to) && t.amount <= r.maxPerTransfer;
    }

    function _allowed(uint256 spend, bool stopped) internal {
        allowedSeen++;
        ghostSpent[block.timestamp / 1 days] += spend;
        ghostCount[block.timestamp / 1 days] += 1;
        if (stopped) ghostAllowedWhileStopped++;
    }

    function _stopped() internal view returns (bool) {
        // forge-lint: disable-next-line(block-timestamp)
        return GUARD.paused() || block.timestamp > GUARD.limits().expiresAt;
    }

    function _value(Order memory o) internal pure returns (uint256) {
        uint256 p = uint256(o.size) * o.limitPrice;
        return p / 1e8 + (p % 1e8 == 0 ? 0 : 1);
    }

    /// One in three: the real engine answers. Otherwise a random (outcome, reason), and an order value
    /// that is the honest one half of the time.
    function _lie(uint256 seed, Order memory o) internal {
        vm.clearMockedCalls();
        if (seed % 3 == 0) return;
        // Independent bits for the outcome (seed % 3 is already taken above, so it alone could never be
        // Allowed), and an OK reason half the time an Allowed is drawn, so "Allowed" lies really happen.
        Outcome outcome = Outcome((seed >> 4) % 3);
        ReasonCode reason =
            outcome == Outcome.Allowed && (seed >> 12) % 2 == 0 ? ReasonCode.OK : ReasonCode((seed >> 8) % 12);
        uint256 v = (seed >> 16) % 2 == 0 ? _value(o) : (seed >> 24) % 2000e6;
        vm.mockCall(ENGINE, abi.encodeWithSelector(IPolicyEngine.checkOrder.selector), abi.encode(outcome, reason, v));
        vm.mockCall(ENGINE, abi.encodeWithSelector(IPolicyEngine.checkTransfer.selector), abi.encode(outcome, reason));
    }

    function proposeOrder(uint256 seed, uint128 size, uint32 price) external {
        Order memory o = Order({
            market: seed % 5 == 0 ? DOGE : seed % 7 == 0 ? ETH : BTC,
            isBuy: true,
            size: uint128(bound(size, 0, 1.2e6)), // 0 included (review F2)
            // a zero price or leverage one call in 16 each (review F2)
            limitPrice: (seed >> 52) % 16 == 0 ? 0 : uint128(bound(price, 1000, 60_000)) * 1e6,
            leverage: (seed >> 56) % 16 == 0 ? 0 : uint8(bound(seed >> 40, 1, 4)),
            ownerOkRequested: (seed >> 48) % 4 == 0
        });
        _lie(seed, o);
        bool stopped = _stopped();
        vm.prank(AGENT);
        try GUARD.proposeOrder(o) returns (uint256 id, Outcome outcome, ReasonCode) {
            if (outcome == Outcome.Allowed) {
                _allowed(_value(o), stopped);
                ghostVenueOrders++;
                if (!_orderWithinRules(o, true)) ghostOrdersOutsideRules++;
            } else if (outcome == Outcome.NeedsOwnerOk) {
                held.push(id);
                if (!_orderWithinRules(o, false)) ghostOrdersOutsideRules++;
            }
        } catch {} // EngineFault (or InvalidProposal from the real engine): nothing happened
    }

    function proposeTransfer(uint256 seed, uint128 amount) external {
        Transfer memory t = Transfer({
            token: (seed >> 60) % 5 == 0 ? address(OTHER) : address(USDC),
            to: (seed >> 56) % 4 == 0 ? STRANGER : RECEIVER,
            amount: uint128(bound(amount, 0, 8e6))
        });
        if (TestToken(t.token).balanceOf(address(GUARD)) < t.amount) return;
        Order memory none;
        _lie(seed, none);
        bool stopped = _stopped();
        vm.prank(AGENT);
        try GUARD.proposeTransfer(t) returns (uint256, Outcome outcome, ReasonCode) {
            if (outcome == Outcome.Allowed) {
                if (t.token == address(USDC) && t.to == RECEIVER) ghostTransferred += t.amount;
                if (!_transferWithinRules(t)) ghostTransfersOutsideRules++;
                _allowed(t.amount, stopped);
            }
        } catch {}
    }

    function approve(uint256 seed) external {
        if (held.length == 0) return;
        uint256 index = seed % held.length;
        uint256 id = held[index];
        held[index] = held[held.length - 1];
        held.pop();
        if (!GUARD.isPending(id)) return;
        Order memory o = GUARD.pendingOrder(id);
        _lie(seed, o);
        bool stopped = _stopped();
        vm.prank(OWNER);
        try GUARD.approvePending(id) returns (Outcome outcome, ReasonCode) {
            if (outcome == Outcome.Allowed) {
                _allowed(_value(o), stopped);
                ghostVenueOrders++;
                if (!_orderWithinRules(o, false)) ghostOrdersOutsideRules++; // the owner's OK replaces the hold rule
            }
        } catch {}
    }

    function pause(uint256 seed) external {
        if (seed % 4 != 0) return;
        vm.prank(GUARDIAN);
        GUARD.pause();
    }

    function unpause() external {
        vm.prank(OWNER);
        GUARD.unpause();
    }

    function warp(uint256 secondsAhead) external {
        skip(bound(secondsAhead, 1, 2 hours)); // crosses UTC days, and the expiry, within a run
    }
}

/// forge-config: default.invariant.depth = 128
contract LyingEngineInvariantTest is GuardFixture {
    LyingEngineHandler internal handler;

    function setUp() public override {
        super.setUp();
        Limits memory l = demoLimits();
        l.expiresAt = uint64(block.timestamp + 5 days); // reachable within a run
        l.dailyCap = 600e6;
        l.maxOrdersPerDay = 6; // low enough that the count binds within a day
        vm.prank(owner);
        guard.setLimits(l);
        handler = new LyingEngineHandler(guard, usdc, address(engine), owner, agent, guardian, receiver);
        targetContract(address(handler));
    }

    function _today() internal view returns (uint256) {
        return block.timestamp / 1 days;
    }

    /// The true value of everything allowed today, worked out by the handler, never passes the cap.
    function invariant_LyingEngine_DailyCapHolds() public view {
        assertLe(handler.ghostSpent(_today()), guard.limits().dailyCap);
    }

    function invariant_LyingEngine_DailyCountHolds() public view {
        assertLe(handler.ghostCount(_today()), guard.limits().maxOrdersPerDay);
    }

    /// The guard's own counters are the truth, not the engine's figures.
    function invariant_LyingEngine_CountersMatchTheTrueValues() public view {
        assertEq(guard.today().spent, handler.ghostSpent(_today()));
        assertEq(guard.today().count, handler.ghostCount(_today()));
    }

    function invariant_LyingEngine_NothingAllowedWhilePausedOrExpired() public view {
        assertEq(handler.ghostAllowedWhileStopped(), 0);
    }

    function invariant_LyingEngine_VaultPaysOnlyAllowedTransfers() public view {
        assertEq(usdc.balanceOf(receiver), handler.ghostTransferred());
    }

    /// U16 / N1: no order reached the venue or the held list outside the owner's per-order rules, and
    /// every venue order is one the handler checked.
    function invariant_LyingEngine_VenueOrdersWithinRules() public view {
        assertEq(handler.ghostOrdersOutsideRules(), 0);
        assertEq(venue.ordersAccepted(), handler.ghostVenueOrders());
    }

    /// U16 / N1: the vault paid only listed tokens to listed receivers within the per-transfer cap.
    function invariant_LyingEngine_VaultPaysListedWithinCap() public view {
        assertEq(handler.ghostTransfersOutsideRules(), 0);
        assertEq(usdc.balanceOf(address(0xBEEF)), 0);
        assertEq(handler.OTHER().balanceOf(address(guard)), 1000e6);
    }
}
