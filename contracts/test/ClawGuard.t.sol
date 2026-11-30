// SPDX-License-Identifier: MIT
// Written with AI help. ClawGuard: roles and keys, two-step ownership, proposals end to end, held
// orders (approve re-checks every other rule), pause, day rollover, vault, receipts, defences.
pragma solidity 0.8.39;

import {GuardFixture} from "./helpers/GuardFixture.sol";
import {ClawGuard} from "../src/ClawGuard.sol";
import {IClawGuard} from "../src/IClawGuard.sol";
import {IPolicyEngine} from "../src/IPolicyEngine.sol";
import {TransferLib} from "../src/TransferLib.sol";
import {
    Context,
    DayState,
    Kind,
    Limits,
    MarketRule,
    Order,
    Outcome,
    ReasonCode,
    TokenRule,
    Transfer
} from "../src/ClawGuardTypes.sol";

contract ClawGuardTest is GuardFixture {
    // ------------------------------------------------------------------ construction and roles

    function test_ConstructorSetsRoles() public view {
        assertEq(guard.owner(), owner);
        assertEq(guard.agent(), agent);
        assertEq(guard.guardian(), guardian);
        assertEq(guard.engine(), address(engine));
        assertEq(guard.venue(), address(venue));
        assertEq(guard.limits().dailyCap, 1200 * Q);
        assertFalse(guard.paused());
    }

    function test_RevertWhen_ConstructorGetsBadRoles() public {
        Limits memory l = demoLimits();
        vm.expectRevert(IClawGuard.ZeroAddress.selector);
        new ClawGuard(address(0), agent, guardian, address(engine), l);
        vm.expectRevert(IClawGuard.AgentIsPrivileged.selector);
        new ClawGuard(owner, owner, guardian, address(engine), l);
        vm.expectRevert(IClawGuard.AgentIsPrivileged.selector);
        new ClawGuard(owner, guardian, guardian, address(engine), l);
        vm.expectRevert(abi.encodeWithSelector(IClawGuard.NotAContract.selector, stranger));
        new ClawGuard(owner, agent, guardian, stranger, l);
    }

    /// The `keys` demo scenario: the agent key cannot change rules, unpause or move funds.
    function test_AgentKeyIsLocked() public {
        vm.startPrank(agent);
        vm.expectRevert(IClawGuard.NotOwner.selector);
        guard.setLimits(demoLimits());
        vm.expectRevert(IClawGuard.NotOwner.selector);
        guard.unpause();
        vm.expectRevert(IClawGuard.NotOwner.selector);
        guard.withdraw(address(usdc), agent, 1);
        vm.stopPrank();
        assertEq(usdc.balanceOf(agent), 0);
    }

    function test_RevertWhen_NonOwnerCallsAnyOwnerFunction() public {
        address[3] memory callers = [agent, guardian, stranger];
        bytes32 confirm = guard.RENOUNCE_CONFIRMATION();
        for (uint256 i = 0; i < callers.length; i++) {
            vm.startPrank(callers[i]);
            vm.expectRevert(IClawGuard.NotOwner.selector);
            guard.setLimits(demoLimits());
            vm.expectRevert(IClawGuard.NotOwner.selector);
            guard.setMarket(DOGE, MarketRule({listed: true, maxSize: 1}));
            vm.expectRevert(IClawGuard.NotOwner.selector);
            guard.setToken(address(usdc), TokenRule({listed: true, maxPerTransfer: type(uint128).max}));
            vm.expectRevert(IClawGuard.NotOwner.selector);
            guard.setReceiver(callers[i], true);
            vm.expectRevert(IClawGuard.NotOwner.selector);
            guard.setEngine(address(engine));
            vm.expectRevert(IClawGuard.NotOwner.selector);
            guard.setVenue(address(venue));
            vm.expectRevert(IClawGuard.NotOwner.selector);
            guard.setAgent(callers[i]);
            vm.expectRevert(IClawGuard.NotOwner.selector);
            guard.setGuardian(callers[i]);
            vm.expectRevert(IClawGuard.NotOwner.selector);
            guard.transferOwnership(callers[i]);
            vm.expectRevert(IClawGuard.NotOwner.selector);
            guard.renounceOwnership(confirm);
            vm.expectRevert(IClawGuard.NotOwner.selector);
            guard.approvePending(0);
            vm.expectRevert(IClawGuard.NotOwner.selector);
            guard.rejectPending(0);
            vm.stopPrank();
        }
    }

    function test_RevertWhen_NonAgentProposes() public {
        address[3] memory callers = [owner, guardian, stranger];
        for (uint256 i = 0; i < callers.length; i++) {
            vm.startPrank(callers[i]);
            vm.expectRevert(IClawGuard.NotAgent.selector);
            guard.proposeOrder(btcOrder(50_000));
            vm.expectRevert(IClawGuard.NotAgent.selector);
            guard.proposeTransfer(usdcTransfer(1));
            vm.stopPrank();
        }
    }

    function test_SetAgentRefusesPrivilegedOrZero() public {
        vm.startPrank(owner);
        vm.expectRevert(IClawGuard.AgentIsPrivileged.selector);
        guard.setAgent(owner);
        vm.expectRevert(IClawGuard.AgentIsPrivileged.selector);
        guard.setAgent(guardian);
        vm.expectRevert(IClawGuard.ZeroAddress.selector);
        guard.setAgent(address(0));
        vm.expectEmit(address(guard));
        emit IClawGuard.AgentSet(agent, stranger);
        guard.setAgent(stranger);
        vm.stopPrank();
        assertEq(guard.agent(), stranger);
    }

    function test_SetGuardianRefusesAgentOrZero() public {
        vm.startPrank(owner);
        vm.expectRevert(IClawGuard.AgentIsPrivileged.selector);
        guard.setGuardian(agent);
        vm.expectRevert(IClawGuard.ZeroAddress.selector);
        guard.setGuardian(address(0));
        guard.setGuardian(stranger);
        vm.stopPrank();
        assertEq(guard.guardian(), stranger);
    }

    function test_SetEngineAndVenueNeedContracts() public {
        vm.startPrank(owner);
        vm.expectRevert(abi.encodeWithSelector(IClawGuard.NotAContract.selector, stranger));
        guard.setEngine(stranger);
        vm.expectRevert(abi.encodeWithSelector(IClawGuard.NotAContract.selector, stranger));
        guard.setVenue(stranger);
        vm.expectRevert(abi.encodeWithSelector(IClawGuard.NotAContract.selector, stranger));
        guard.setToken(stranger, TokenRule({listed: true, maxPerTransfer: 1}));
        address engine2 = address(new OverCapEngine());
        vm.expectEmit(address(guard));
        emit IClawGuard.EngineSet(address(engine), engine2);
        guard.setEngine(engine2);
        vm.stopPrank();
        assertEq(guard.engine(), engine2);
    }

    function test_OwnerSettersStoreAndEmit() public {
        Limits memory l = demoLimits();
        l.maxLeverage = 5;
        vm.startPrank(owner);
        vm.expectEmit(address(guard));
        emit IClawGuard.LimitsSet(l);
        guard.setLimits(l);
        vm.expectEmit(address(guard));
        emit IClawGuard.MarketSet(DOGE, MarketRule({listed: true, maxSize: 7}));
        guard.setMarket(DOGE, MarketRule({listed: true, maxSize: 7}));
        vm.expectEmit(address(guard));
        emit IClawGuard.ReceiverSet(receiver, false);
        guard.setReceiver(receiver, false);
        vm.expectRevert(IClawGuard.ZeroAddress.selector);
        guard.setReceiver(address(0), true);
        vm.stopPrank();
        assertEq(guard.limits().maxLeverage, 5);
        assertEq(guard.market(DOGE).maxSize, 7);
        assertEq(guard.token(address(usdc)).maxPerTransfer, 5 * Q);
        assertFalse(guard.isReceiver(receiver));
    }

    function test_RejectsEth() public {
        vm.deal(stranger, 1 ether);
        vm.prank(stranger);
        (bool ok,) = address(guard).call{value: 1}("");
        assertFalse(ok);
        vm.prank(stranger);
        (ok,) = address(guard).call{value: 1}(abi.encodeWithSignature("nope()"));
        assertFalse(ok);
        assertEq(address(guard).balance, 0);
    }

    // ------------------------------------------------------------------ two-step ownership

    function test_TwoStepOwnership() public {
        address team = makeAddr("team");
        vm.prank(owner);
        vm.expectEmit(address(guard));
        emit IClawGuard.OwnershipTransferStarted(owner, team);
        guard.transferOwnership(team);
        assertEq(guard.owner(), owner, "owner unchanged until accepted");
        assertEq(guard.pendingOwner(), team);

        vm.prank(stranger);
        vm.expectRevert(IClawGuard.NotPendingOwner.selector);
        guard.acceptOwnership();

        vm.prank(team);
        vm.expectEmit(address(guard));
        emit IClawGuard.OwnershipTransferred(owner, team);
        guard.acceptOwnership();
        assertEq(guard.owner(), team);
        assertEq(guard.pendingOwner(), address(0));

        vm.prank(owner);
        vm.expectRevert(IClawGuard.NotOwner.selector);
        guard.setLimits(demoLimits());
    }

    function test_TransferOwnershipCanBeCancelledAndNeverGoesToTheAgent() public {
        vm.startPrank(owner);
        vm.expectRevert(IClawGuard.AgentIsPrivileged.selector);
        guard.transferOwnership(agent);
        guard.transferOwnership(stranger);
        guard.transferOwnership(address(0));
        vm.stopPrank();
        vm.prank(stranger);
        vm.expectRevert(IClawGuard.NotPendingOwner.selector);
        guard.acceptOwnership();
        vm.prank(address(0));
        vm.expectRevert(IClawGuard.NotPendingOwner.selector);
        guard.acceptOwnership();
    }

    function test_PendingOwnerCannotAcceptAfterBecomingTheAgent() public {
        vm.startPrank(owner);
        guard.transferOwnership(stranger);
        vm.expectRevert(IClawGuard.AgentIsPrivileged.selector);
        guard.setAgent(stranger); // the named next owner cannot become the agent either
        vm.stopPrank();
    }

    function test_RenounceNeedsTheConfirmation() public {
        bytes32 confirm = guard.RENOUNCE_CONFIRMATION();
        vm.prank(guardian);
        guard.pause(); // renounce needs a paused guard (U12, R9)
        vm.startPrank(owner);
        vm.expectRevert(IClawGuard.RenounceNotConfirmed.selector);
        guard.renounceOwnership(bytes32(0));
        guard.renounceOwnership(confirm);
        vm.stopPrank();
        assertEq(guard.owner(), address(0));
    }

    // ------------------------------------------------------------------ orders

    function test_AllowedOrderGoesToTheVenueWithAReceipt() public {
        Order memory o = btcOrder(50_000); // 250
        vm.expectEmit(address(guard));
        emit IClawGuard.Decision(0, agent, Kind.Order, Outcome.Allowed, ReasonCode.OK, keccak256(abi.encode(o)), T0);
        vm.prank(agent);
        (uint256 id, Outcome outcome, ReasonCode reason) = guard.proposeOrder(o);
        assertEq(id, 0);
        assertEq(uint8(outcome), uint8(Outcome.Allowed));
        assertEq(uint8(reason), uint8(ReasonCode.OK));
        assertEq(venue.ordersAccepted(), 1);
        DayState memory d = guard.today();
        assertEq(d.spent, 250 * Q);
        assertEq(d.count, 1);
        assertEq(guard.nextId(), 1);
    }

    function test_BlockedOrderChangesNothingButTheReceipt() public {
        Order memory o = btcOrder(50_000);
        o.market = DOGE;
        vm.expectEmit(address(guard));
        emit IClawGuard.Decision(
            0, agent, Kind.Order, Outcome.Blocked, ReasonCode.MARKET_NOT_LISTED, keccak256(abi.encode(o)), T0
        );
        vm.prank(agent);
        guard.proposeOrder(o);
        assertEq(venue.ordersAccepted(), 0);
        assertEq(guard.today().spent, 0);
        assertEq(guard.today().count, 0);
        assertFalse(guard.isPending(0));
    }

    function test_LeverageAboveLimitIsBlocked() public {
        Order memory o = btcOrder(50_000);
        o.leverage = 50;
        vm.prank(agent);
        (, Outcome outcome, ReasonCode reason) = guard.proposeOrder(o);
        assertEq(uint8(outcome), uint8(Outcome.Blocked));
        assertEq(uint8(reason), uint8(ReasonCode.LEVERAGE_ABOVE_LIMIT));
        assertEq(venue.ordersAccepted(), 0);
    }

    function test_RevertWhen_InvalidProposalNoReceiptNoId() public {
        Order memory o = btcOrder(50_000);
        o.size = 0;
        vm.prank(agent);
        vm.expectRevert(IPolicyEngine.InvalidProposal.selector);
        guard.proposeOrder(o);
        assertEq(guard.nextId(), 0);
    }

    function test_RevertWhen_VenueNotSet() public {
        ClawGuard g = new ClawGuard(owner, agent, guardian, address(engine), demoLimits());
        vm.prank(agent);
        vm.expectRevert(IClawGuard.VenueNotSet.selector);
        g.proposeOrder(btcOrder(50_000));
    }

    function test_IdsIncreaseAcrossOrdersAndTransfers() public {
        vm.startPrank(agent);
        (uint256 a,,) = guard.proposeOrder(btcOrder(50_000));
        (uint256 b,,) = guard.proposeTransfer(usdcTransfer(1));
        (uint256 c,,) = guard.proposeOrder(btcOrder(1));
        vm.stopPrank();
        assertEq(a, 0);
        assertEq(b, 1);
        assertEq(c, 2);
    }

    // ------------------------------------------------------------------ held orders

    function _hold() internal returns (uint256 id, Order memory o) {
        o = btcOrder(80_000); // 400: above the 300 confirm threshold, under the 500 cap
        vm.prank(agent);
        Outcome outcome;
        (id, outcome,) = guard.proposeOrder(o);
        assertEq(uint8(outcome), uint8(Outcome.NeedsOwnerOk));
    }

    function test_HeldOrderIsStoredNotSentNotCounted() public {
        (uint256 id, Order memory o) = _hold();
        assertTrue(guard.isPending(id));
        assertEq(keccak256(abi.encode(guard.pendingOrder(id))), keccak256(abi.encode(o)));
        assertEq(venue.ordersAccepted(), 0);
        assertEq(guard.today().spent, 0);
        assertEq(guard.today().count, 0);
    }

    function test_ApproveSendsTheHeldOrderWithASecondReceipt() public {
        (uint256 id, Order memory o) = _hold();
        vm.warp(T0 + 60);
        vm.expectEmit(address(guard));
        emit IClawGuard.Decision(
            id, agent, Kind.Order, Outcome.Allowed, ReasonCode.OK, keccak256(abi.encode(o)), T0 + 60
        );
        vm.prank(owner);
        (Outcome outcome, ReasonCode reason) = guard.approvePending(id);
        assertEq(uint8(outcome), uint8(Outcome.Allowed));
        assertEq(uint8(reason), uint8(ReasonCode.OK));
        assertFalse(guard.isPending(id));
        assertEq(venue.ordersAccepted(), 1);
        assertEq(guard.today().spent, 400 * Q);
        assertEq(guard.today().count, 1);
    }

    function test_ApproveKeepsTheAgentAskedFlagOutOfTheWay() public {
        Order memory o = btcOrder(50_000); // 250, under the threshold, but the agent asked
        o.ownerOkRequested = true;
        vm.prank(agent);
        (uint256 id, Outcome first,) = guard.proposeOrder(o);
        assertEq(uint8(first), uint8(Outcome.NeedsOwnerOk));
        vm.prank(owner);
        (Outcome outcome,) = guard.approvePending(id);
        assertEq(uint8(outcome), uint8(Outcome.Allowed));
    }

    /// Q15: the agent may ask for the owner's OK, but only the owner key can give (or refuse) it.
    function test_AgentCannotApproveItsOwnRequest() public {
        Order memory o = btcOrder(50_000); // 250: under the threshold, the agent asks anyway
        o.ownerOkRequested = true;
        vm.prank(agent);
        (uint256 id, Outcome outcome,) = guard.proposeOrder(o);
        assertEq(uint8(outcome), uint8(Outcome.NeedsOwnerOk));

        address[2] memory notOwners = [agent, guardian];
        for (uint256 i = 0; i < notOwners.length; i++) {
            vm.startPrank(notOwners[i]);
            vm.expectRevert(IClawGuard.NotOwner.selector);
            guard.approvePending(id);
            vm.expectRevert(IClawGuard.NotOwner.selector);
            guard.rejectPending(id);
            vm.stopPrank();
        }
        assertTrue(guard.isPending(id), "still held for the owner");
        assertEq(venue.ordersAccepted(), 0, "nothing reached the venue");
        assertEq(guard.today().spent, 0);
    }

    function test_ApproveRechecksTheDailyCap() public {
        (uint256 id,) = _hold(); // 400 held
        vm.startPrank(agent);
        guard.proposeOrder(btcOrder(60_000)); // 300
        guard.proposeOrder(btcOrder(60_000)); // 300
        guard.proposeOrder(btcOrder(60_000)); // 300 -> 900 spent
        vm.stopPrank();
        vm.prank(owner);
        (Outcome outcome, ReasonCode reason) = guard.approvePending(id); // 900 + 400 > 1200
        assertEq(uint8(outcome), uint8(Outcome.Blocked));
        assertEq(uint8(reason), uint8(ReasonCode.ABOVE_DAILY_CAP));
        assertFalse(guard.isPending(id));
        assertEq(venue.ordersAccepted(), 3);
        assertEq(guard.today().spent, 900 * Q);
    }

    function test_ApproveWhilePausedIsBlocked() public {
        (uint256 id,) = _hold();
        vm.prank(guardian);
        guard.pause();
        vm.prank(owner);
        (Outcome outcome, ReasonCode reason) = guard.approvePending(id);
        assertEq(uint8(outcome), uint8(Outcome.Blocked));
        assertEq(uint8(reason), uint8(ReasonCode.PAUSED));
        assertEq(venue.ordersAccepted(), 0);
    }

    function test_ApproveAfterTheMarketWasDelistedIsBlocked() public {
        (uint256 id,) = _hold();
        vm.prank(owner);
        guard.setMarket(BTC, MarketRule({listed: false, maxSize: 0}));
        vm.prank(owner);
        (, ReasonCode reason) = guard.approvePending(id);
        assertEq(uint8(reason), uint8(ReasonCode.MARKET_NOT_LISTED));
    }

    function test_RejectWritesABlockedReceipt() public {
        (uint256 id, Order memory o) = _hold();
        vm.expectEmit(address(guard));
        emit IClawGuard.Decision(
            id, agent, Kind.Order, Outcome.Blocked, ReasonCode.NEEDS_OWNER_OK, keccak256(abi.encode(o)), T0
        );
        vm.expectEmit(address(guard));
        emit IClawGuard.PendingRejected(id);
        vm.prank(owner);
        guard.rejectPending(id);
        assertFalse(guard.isPending(id));
        assertEq(venue.ordersAccepted(), 0);
    }

    function test_RevertWhen_ResolvingSomethingNotHeld() public {
        (uint256 id,) = _hold();
        vm.startPrank(owner);
        guard.approvePending(id);
        vm.expectRevert(abi.encodeWithSelector(IClawGuard.NotPending.selector, id));
        guard.approvePending(id);
        vm.expectRevert(abi.encodeWithSelector(IClawGuard.NotPending.selector, id));
        guard.rejectPending(id);
        vm.expectRevert(abi.encodeWithSelector(IClawGuard.NotPending.selector, 99));
        guard.approvePending(99);
        vm.stopPrank();
        vm.expectRevert(abi.encodeWithSelector(IClawGuard.NotPending.selector, id));
        guard.pendingOrder(id);
    }

    // ------------------------------------------------------------------ transfers and the vault

    function test_AllowedTransferMovesTokens() public {
        Transfer memory t = usdcTransfer(5);
        vm.expectEmit(address(guard));
        emit IClawGuard.Decision(0, agent, Kind.Transfer, Outcome.Allowed, ReasonCode.OK, keccak256(abi.encode(t)), T0);
        vm.prank(agent);
        guard.proposeTransfer(t);
        assertEq(usdc.balanceOf(receiver), 5 * Q);
        assertEq(usdc.balanceOf(address(guard)), 95 * Q);
        assertEq(guard.today().spent, 5 * Q);
    }

    function test_TransferToUnlistedReceiverMovesNothing() public {
        Transfer memory t = usdcTransfer(1);
        t.to = stranger;
        vm.prank(agent);
        (, Outcome outcome, ReasonCode reason) = guard.proposeTransfer(t);
        assertEq(uint8(outcome), uint8(Outcome.Blocked));
        assertEq(uint8(reason), uint8(ReasonCode.RECEIVER_NOT_LISTED));
        assertEq(usdc.balanceOf(stranger), 0);
        assertEq(usdc.balanceOf(address(guard)), 100 * Q);
    }

    function test_TransferAboveCapMovesNothing() public {
        vm.prank(agent);
        (,, ReasonCode reason) = guard.proposeTransfer(usdcTransfer(6));
        assertEq(uint8(reason), uint8(ReasonCode.ABOVE_TRANSFER_CAP));
        assertEq(usdc.balanceOf(receiver), 0);
    }

    /// Q20: a transfer the vault cannot pay reverts as a whole: no receipt id is used and no counter
    /// moves. On chain a reverted transaction keeps no logs, so such a failed try leaves no receipt
    /// (docs/THREAT_MODEL.md T17). (Foundry's log recorder would still show the Decision event that
    /// was emitted before the token call reverted; a real chain discards it with the revert.)
    function test_RevertWhen_VaultCannotPay_LeavesNoTrace() public {
        vm.prank(owner);
        guard.withdraw(address(usdc), owner, 98 * Q); // 2 left
        vm.prank(agent);
        vm.expectRevert(); // ERC20InsufficientBalance from the token
        guard.proposeTransfer(usdcTransfer(3));
        assertEq(guard.nextId(), 0, "no receipt id was used");
        assertEq(guard.today().count, 0);
        assertEq(guard.today().spent, 0);
        assertEq(usdc.balanceOf(address(guard)), 2 * Q);
        assertEq(usdc.balanceOf(receiver), 0);
    }

    function test_OwnerWithdraws() public {
        vm.prank(owner);
        vm.expectEmit(address(guard));
        emit IClawGuard.Withdrawn(address(usdc), owner, 10 * Q);
        guard.withdraw(address(usdc), owner, 10 * Q);
        assertEq(usdc.balanceOf(owner), 10 * Q);
        vm.prank(owner);
        vm.expectRevert(IClawGuard.ZeroAddress.selector);
        guard.withdraw(address(usdc), address(0), 1);
    }

    function test_TransfersAndOrdersShareTheDailyCounters() public {
        vm.startPrank(agent);
        guard.proposeOrder(btcOrder(60_000)); // 300
        guard.proposeTransfer(usdcTransfer(5)); // 5
        vm.stopPrank();
        DayState memory d = guard.today();
        assertEq(d.spent, 305 * Q);
        assertEq(d.count, 2);
    }

    // ------------------------------------------------------------------ pause

    /// The `pause` demo scenario.
    function test_GuardianPausesOnlyOwnerUnpauses() public {
        vm.prank(guardian);
        vm.expectEmit(address(guard));
        emit IClawGuard.Paused(guardian);
        guard.pause();
        assertTrue(guard.paused());

        vm.prank(agent);
        (, Outcome outcome, ReasonCode reason) = guard.proposeOrder(btcOrder(50_000));
        assertEq(uint8(outcome), uint8(Outcome.Blocked));
        assertEq(uint8(reason), uint8(ReasonCode.PAUSED));

        vm.prank(guardian);
        vm.expectRevert(IClawGuard.NotOwner.selector);
        guard.unpause();
        vm.prank(agent);
        vm.expectRevert(IClawGuard.NotGuardianOrOwner.selector);
        guard.pause();

        vm.prank(owner);
        guard.unpause();
        vm.prank(agent);
        (, outcome,) = guard.proposeOrder(btcOrder(50_000));
        assertEq(uint8(outcome), uint8(Outcome.Allowed));
    }

    function test_PauseAndUnpauseAreIdempotent() public {
        vm.startPrank(owner);
        guard.pause();
        vm.recordLogs();
        guard.pause();
        assertEq(vm.getRecordedLogs().length, 0);
        guard.unpause();
        vm.recordLogs();
        guard.unpause();
        assertEq(vm.getRecordedLogs().length, 0);
        vm.stopPrank();
    }

    // ------------------------------------------------------------------ days and expiry

    function test_CountersResetOnANewUtcDay() public {
        vm.prank(agent);
        guard.proposeOrder(btcOrder(60_000));
        assertEq(guard.today().count, 1);
        uint256 nextMidnight = (uint256(T0) / 1 days + 1) * 1 days;
        vm.warp(nextMidnight - 1);
        assertEq(guard.today().count, 1);
        vm.warp(nextMidnight);
        assertEq(guard.today().count, 0);
        assertEq(guard.today().spent, 0);
    }

    function test_ExpiredRulesBlock() public {
        vm.warp(T0 + 7 days + 1);
        vm.prank(agent);
        (,, ReasonCode reason) = guard.proposeOrder(btcOrder(50_000));
        assertEq(uint8(reason), uint8(ReasonCode.RULES_EXPIRED));
    }

    // ------------------------------------------------------------------ defences

    function test_RevertWhen_EngineAllowsOverTheDailyCap() public {
        address faulty = address(new OverCapEngine());
        vm.prank(owner);
        guard.setEngine(faulty);
        vm.prank(agent);
        vm.expectRevert(IClawGuard.EngineFault.selector);
        guard.proposeOrder(btcOrder(50_000));
    }

    function test_RevertWhen_VenueReentersTheGuard() public {
        ReentrantVenue evil = new ReentrantVenue(guard);
        vm.startPrank(owner);
        guard.setVenue(address(evil));
        guard.setAgent(address(evil));
        vm.stopPrank();
        vm.prank(address(evil));
        vm.expectRevert(IClawGuard.Reentrancy.selector);
        guard.proposeOrder(btcOrder(50_000));
    }
}

/// A faulty engine: answers Allowed with a notional over the demo daily cap (for defence tests).
contract OverCapEngine is IPolicyEngine {
    function checkOrder(Order calldata, MarketRule calldata, Limits calldata, Context calldata)
        external
        pure
        returns (Outcome, ReasonCode, uint256)
    {
        return (Outcome.Allowed, ReasonCode.OK, 1201e6);
    }

    function checkTransfer(Transfer calldata, TokenRule calldata, bool, Limits calldata, Context calldata)
        external
        pure
        returns (Outcome, ReasonCode)
    {
        return (Outcome.Allowed, ReasonCode.OK);
    }
}

/// A venue that tries to propose again while the guard is sending it an order.
contract ReentrantVenue {
    ClawGuard internal immutable GUARD;

    constructor(ClawGuard g) {
        GUARD = g;
    }

    function submitOrder(uint256, Order calldata order) external {
        GUARD.proposeOrder(order);
    }
}
