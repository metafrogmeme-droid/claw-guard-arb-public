// SPDX-License-Identifier: MIT
// Written with AI help. Second-opinion review of the freeze commit 9c0e1b4 (docs/AUDIT.md, findings Z1 and
// Z2), owner decision U25 ("go"). Z1: both receipts of a held order carry the hash of the order as proposed,
// and the venue receives that order. Z2: the agent key can never also be a listed receiver.
pragma solidity 0.8.39;

import {Vm} from "forge-std/Test.sol";
import {GuardFixture} from "./helpers/GuardFixture.sol";
import {IClawGuard} from "../src/IClawGuard.sol";
import {IPerpVenue} from "../src/IPerpVenue.sol";
import {Kind, Order, Outcome, ReasonCode} from "../src/ClawGuardTypes.sol";

/// A test venue that keeps the last order its guard sent, field by field.
contract RecordingVenue is IPerpVenue {
    address public immutable GUARD;
    Order public last;
    uint256 public received;

    constructor(address guard_) {
        GUARD = guard_;
    }

    function submitOrder(uint256, Order calldata order) external {
        require(msg.sender == GUARD, "not guard");
        last = order;
        ++received;
    }
}

contract ReviewZTest is GuardFixture {
    bytes32 internal constant DECISION_TOPIC = keccak256("Decision(uint256,address,uint8,uint8,uint8,bytes32,uint64)");

    RecordingVenue internal recorder;

    function setUp() public override {
        super.setUp();
        recorder = new RecordingVenue(address(guard));
        vm.prank(owner);
        guard.setVenue(address(recorder));
    }

    /// The payloadHash of the guard's last Decision receipt in the recorded logs.
    function lastPayloadHash() internal view returns (bytes32 h) {
        Vm.Log[] memory logs = vm.getRecordedLogs();
        bool found;
        for (uint256 i = 0; i < logs.length; i++) {
            if (logs[i].emitter == address(guard) && logs[i].topics[0] == DECISION_TOPIC) {
                (,,, h,) = abi.decode(logs[i].data, (uint8, uint8, uint8, bytes32, uint64));
                found = true;
            }
        }
        assertTrue(found, "no Decision receipt");
    }

    /// 250 quote units: under the 300 threshold, so held only because the agent asks.
    function flaggedOrder() internal pure returns (Order memory o) {
        o = btcOrder(50_000);
        o.ownerOkRequested = true;
    }

    function holdAsAgent(Order memory o) internal returns (uint256 id) {
        vm.prank(agent);
        Outcome outcome;
        (id, outcome,) = guard.proposeOrder(o);
        assertEq(uint8(outcome), uint8(Outcome.NeedsOwnerOk));
    }

    // ================================================================== Z1

    function test_Z1_ApproveReceiptOfAFlaggedOrderCarriesTheProposedHash() public {
        Order memory o = flaggedOrder();
        uint256 id = holdAsAgent(o);
        vm.expectEmit(address(guard));
        emit IClawGuard.Decision(
            id, agent, Kind.Order, Outcome.Allowed, ReasonCode.OK, keccak256(abi.encode(o)), uint64(block.timestamp)
        );
        vm.prank(owner);
        guard.approvePending(id);
    }

    function test_Z1_TheVenueReceivesTheHeldOrderAsProposed() public {
        Order memory o = flaggedOrder();
        uint256 id = holdAsAgent(o);
        vm.prank(owner);
        guard.approvePending(id);
        assertEq(recorder.received(), 1);
        (bytes32 m, bool isBuy, uint128 size, uint128 price, uint8 leverage, bool asked) = recorder.last();
        assertEq(
            keccak256(abi.encode(Order(m, isBuy, size, price, leverage, asked))),
            keccak256(abi.encode(o)),
            "the venue got the order as held"
        );
        assertTrue(asked, "the agent's request stays on the order");
    }

    /// The re-check still ignores the agent's request (it was the owner's OK), so the order is not held again.
    function test_Z1_TheRecheckStillIgnoresTheAgentsRequest() public {
        uint256 id = holdAsAgent(flaggedOrder());
        vm.prank(owner);
        (Outcome outcome, ReasonCode reason) = guard.approvePending(id);
        assertEq(uint8(outcome), uint8(Outcome.Allowed));
        assertEq(uint8(reason), uint8(ReasonCode.OK));
        assertEq(guard.heldCount(), 0);
    }

    /// A blocked approve (paused) keeps the proposed hash too.
    function test_Z1_BlockedApproveOfAFlaggedOrderKeepsTheProposedHash() public {
        Order memory o = flaggedOrder();
        uint256 id = holdAsAgent(o);
        vm.prank(guardian);
        guard.pause();
        vm.recordLogs();
        vm.prank(owner);
        (Outcome outcome, ReasonCode reason) = guard.approvePending(id);
        assertEq(uint8(outcome), uint8(Outcome.Blocked));
        assertEq(uint8(reason), uint8(ReasonCode.PAUSED));
        assertEq(lastPayloadHash(), keccak256(abi.encode(o)));
        assertEq(recorder.received(), 0);
    }

    /// Any held order, held by the agent's request or by the threshold, approved or rejected: the second
    /// receipt carries the same payloadHash as the first.
    function testFuzz_Z1_BothReceiptsOfAHeldOrderCarryTheSameHash(uint256 price, bool asked, bool approve) public {
        // Held by the threshold: notional above 300 and at most the 500 cap (price 60,001..100,000).
        // Asked by the agent: any price up to the cap.
        price = asked ? bound(price, 1, 100_000) : bound(price, 60_001, 100_000);
        // casting to uint128 cannot truncate: price is at most 100,000
        // forge-lint: disable-next-line(unsafe-typecast)
        Order memory o = btcOrder(uint128(price));
        o.ownerOkRequested = asked;
        vm.recordLogs();
        uint256 id = holdAsAgent(o);
        bytes32 first = lastPayloadHash();
        assertEq(first, keccak256(abi.encode(o)));
        vm.recordLogs();
        vm.prank(owner);
        if (approve) guard.approvePending(id);
        else guard.rejectPending(id);
        assertEq(lastPayloadHash(), first, "both receipts carry the same hash");
    }

    // ================================================================== Z2

    function test_Z2_SetReceiverRefusesTheAgent() public {
        vm.prank(owner);
        vm.expectRevert(abi.encodeWithSelector(IClawGuard.AgentIsReceiver.selector, agent));
        guard.setReceiver(agent, true);
        assertFalse(guard.isReceiver(agent));
    }

    /// Taking an address off the list needs no check, so state from before the fix can always be cleaned up.
    function test_Z2_UnlistingTheAgentIsAllowed() public {
        vm.prank(owner);
        vm.expectEmit(address(guard));
        emit IClawGuard.ReceiverSet(agent, false);
        guard.setReceiver(agent, false);
        assertFalse(guard.isReceiver(agent));
    }

    function test_Z2_SetAgentRefusesAListedReceiver() public {
        vm.prank(owner);
        vm.expectRevert(abi.encodeWithSelector(IClawGuard.AgentIsReceiver.selector, receiver));
        guard.setAgent(receiver);
        assertEq(guard.agent(), agent);
    }

    /// Once the receiver is taken off the list, the same address can become the agent.
    function test_Z2_AnUnlistedAddressCanBecomeTheAgent() public {
        vm.startPrank(owner);
        guard.setReceiver(receiver, false);
        guard.setAgent(receiver);
        vm.stopPrank();
        assertEq(guard.agent(), receiver);
        vm.prank(receiver);
        (, Outcome outcome, ReasonCode reason) = guard.proposeTransfer(usdcTransfer(5));
        assertEq(uint8(outcome), uint8(Outcome.Blocked));
        assertEq(uint8(reason), uint8(ReasonCode.RECEIVER_NOT_LISTED));
        assertEq(usdc.balanceOf(receiver), 0);
    }

    /// Whichever order the owner tries, the agent never ends up a listed receiver.
    function testFuzz_Z2_TheAgentIsNeverAListedReceiver(address x, bool agentFirst) public {
        vm.assume(x != address(0) && x != owner && x != guardian && x != agent && x != receiver);
        vm.startPrank(owner);
        if (agentFirst) {
            guard.setAgent(x);
            vm.expectRevert(abi.encodeWithSelector(IClawGuard.AgentIsReceiver.selector, x));
            guard.setReceiver(x, true);
        } else {
            guard.setReceiver(x, true);
            vm.expectRevert(abi.encodeWithSelector(IClawGuard.AgentIsReceiver.selector, x));
            guard.setAgent(x);
        }
        vm.stopPrank();
        assertFalse(guard.isReceiver(guard.agent()));
    }
}
