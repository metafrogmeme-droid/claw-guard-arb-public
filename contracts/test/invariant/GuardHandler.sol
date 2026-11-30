// SPDX-License-Identifier: MIT
// Written with AI help. Drives ClawGuard with random sequences of every action and keeps ghost
// totals computed independently of the guard (from the handler's own view of what was allowed).
pragma solidity 0.8.39;

import {CommonBase} from "forge-std/Base.sol";
import {StdCheats} from "forge-std/StdCheats.sol";
import {StdUtils} from "forge-std/StdUtils.sol";
import {ClawGuard} from "../../src/ClawGuard.sol";
import {TestToken} from "../../src/TestToken.sol";
import {Order, Outcome, Transfer} from "../../src/ClawGuardTypes.sol";

contract GuardHandler is CommonBase, StdCheats, StdUtils {
    ClawGuard internal immutable GUARD;
    TestToken internal immutable USDC;
    address internal immutable OWNER;
    address internal immutable AGENT;
    address internal immutable GUARDIAN;
    address internal immutable RECEIVER;
    address internal immutable STRANGER;

    bytes32 internal constant BTC = "BTC";
    bytes32 internal constant ETH = "ETH";
    bytes32 internal constant DOGE = "DOGE";
    bytes32[3] internal markets = [BTC, ETH, DOGE];
    uint256[] internal held;

    // Ghosts: what the handler saw allowed, per UTC day.
    mapping(uint256 day => uint256 spend) public ghostSpent;
    mapping(uint256 day => uint256 n) public ghostCount;
    uint256 public ghostOrdersSentToVenue;
    uint256 public ghostTransferred;
    uint256 public calls;
    uint256 public ghostCapReached; // allowed proposals that left today's spend within 50 of the cap

    constructor(
        ClawGuard guard,
        TestToken usdc,
        address owner,
        address agent,
        address guardian,
        address receiver,
        address stranger
    ) {
        GUARD = guard;
        USDC = usdc;
        OWNER = owner;
        AGENT = agent;
        GUARDIAN = guardian;
        RECEIVER = receiver;
        STRANGER = stranger;
    }

    function _day() internal view returns (uint256) {
        return block.timestamp / 1 days;
    }

    function _notional(uint256 size, uint256 price) internal pure returns (uint256) {
        uint256 p = size * price;
        return p / 1e8 + (p % 1e8 == 0 ? 0 : 1);
    }

    /// Mostly realistic orders near the caps, with occasional violations: DOGE (unlisted) 1 in 5,
    /// size up to 20% over the market maximum, leverage up to 4x (limit 3x), "ask the owner" 1 in 8.
    function proposeOrder(uint256 seed, uint128 size, uint128 price, uint8 leverage) external {
        calls++;
        uint256 pick = seed % 10;
        bytes32 market = pick < 4 ? BTC : pick < 8 ? ETH : DOGE;
        bool isEth = market == ETH;
        Order memory o = Order({
            market: market,
            isBuy: seed % 2 == 0,
            size: uint128(bound(size, 1, isEth ? 1.2e7 : 1.2e6)), // ETH max 0.1, BTC max 0.01
            limitPrice: uint128(bound(price, isEth ? 1000e6 : 20_000e6, isEth ? 5000e6 : 60_000e6)),
            leverage: uint8(bound(leverage, 1, 4)),
            ownerOkRequested: seed % 8 == 7
        });
        vm.prank(AGENT);
        (uint256 id, Outcome outcome,) = GUARD.proposeOrder(o);
        if (outcome == Outcome.Allowed) {
            ghostSpent[_day()] += _notional(o.size, o.limitPrice);
            ghostCount[_day()] += 1;
            ghostOrdersSentToVenue += 1;
            _noteCap();
        } else if (outcome == Outcome.NeedsOwnerOk) {
            held.push(id);
        }
    }

    function proposeTransfer(uint128 amount, bool listedReceiver) external {
        calls++;
        Transfer memory t = Transfer({
            token: address(USDC), to: listedReceiver ? RECEIVER : STRANGER, amount: uint128(bound(amount, 1, 8e6))
        });
        if (USDC.balanceOf(address(GUARD)) < t.amount) return; // a vault that cannot pay reverts (Q20)
        vm.prank(AGENT);
        (, Outcome outcome,) = GUARD.proposeTransfer(t);
        if (outcome == Outcome.Allowed) {
            ghostSpent[_day()] += t.amount;
            ghostCount[_day()] += 1;
            ghostTransferred += t.amount;
            _noteCap();
        }
    }

    function approve(uint256 index) external {
        calls++;
        if (held.length == 0) return;
        index = index % held.length;
        uint256 id = held[index];
        Order memory o = GUARD.pendingOrder(id);
        _drop(index);
        vm.prank(OWNER);
        (Outcome outcome,) = GUARD.approvePending(id);
        if (outcome == Outcome.Allowed) {
            ghostSpent[_day()] += _notional(o.size, o.limitPrice);
            ghostCount[_day()] += 1;
            ghostOrdersSentToVenue += 1;
            _noteCap();
        }
    }

    function reject(uint256 index) external {
        calls++;
        if (held.length == 0) return;
        index = index % held.length;
        uint256 id = held[index];
        _drop(index);
        vm.prank(OWNER);
        GUARD.rejectPending(id);
    }

    /// Pausing is rarer than the other actions (1 in 6), so the cap and count rules stay in play.
    function pause(uint256 seed) external {
        calls++;
        if (seed % 6 != 0) return;
        vm.prank(seed % 12 == 0 ? OWNER : GUARDIAN);
        GUARD.pause();
    }

    function unpause() external {
        calls++;
        vm.prank(OWNER);
        GUARD.unpause();
    }

    function warp(uint256 secondsAhead) external {
        calls++;
        skip(bound(secondsAhead, 1, 1 hours)); // many actions per UTC day, with day changes
    }

    function heldCount() external view returns (uint256) {
        return held.length;
    }

    function _noteCap() internal {
        if (ghostSpent[_day()] + 50e6 >= GUARD.limits().dailyCap) ghostCapReached += 1;
    }

    function _drop(uint256 index) internal {
        held[index] = held[held.length - 1];
        held.pop();
    }
}
