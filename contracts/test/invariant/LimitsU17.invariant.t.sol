// SPDX-License-Identifier: MIT
// Written with AI help. Owner decision U17 (docs/THREAT_MODEL.md T31): stateful invariants over random
// sequences of setLimits calls (fitting and not fitting) and day changes. A handler of its own, so the
// daily-cap invariants in ClawGuard.invariant.t.sol are not disturbed by the owner changing caps mid-day.
pragma solidity 0.8.39;

import {CommonBase} from "forge-std/Base.sol";
import {StdCheats} from "forge-std/StdCheats.sol";
import {StdUtils} from "forge-std/StdUtils.sol";
import {GuardFixture} from "../helpers/GuardFixture.sol";
import {LimitsRules} from "../helpers/LimitsRules.sol";
import {ClawGuard} from "../../src/ClawGuard.sol";
import {Limits} from "../../src/ClawGuardTypes.sol";

contract LimitsHandler is CommonBase, StdCheats, StdUtils {
    ClawGuard internal immutable GUARD;
    address internal immutable OWNER;

    // Ghosts, worked out from the reference in helpers/LimitsRules.sol, not from the guard.
    uint256 public mismatches; // accepted although it should be refused, or the other way round
    uint256 public wrongErrors; // refused with an error other than the first broken rule's
    uint256 public accepted;
    uint256 public refused;
    uint256 public lastSetAt; // block time of the last accepted setLimits (the constructor at first)
    bytes32 public expectedHash; // keccak256(abi.encode(limits)) of the last accepted limits

    constructor(ClawGuard guard, address owner) {
        GUARD = guard;
        OWNER = owner;
        lastSetAt = block.timestamp;
        expectedHash = keccak256(abi.encode(guard.limits()));
    }

    /// The owner sets random limits. `flags` bit 7 zeroes some fields (bits 0-3), bit 6 puts the expiry at or
    /// before the block time and bit 5 lifts the daily cap to the per-order cap, so every rule is broken often
    /// and enough calls still fit together.
    function setLimits(
        uint128 maxOrderNotional,
        uint128 dailyCap,
        uint32 maxOrdersPerDay,
        uint8 maxLeverage,
        uint64 expiryOffset,
        uint128 confirmAbove,
        uint8 flags
    ) external {
        Limits memory l = Limits({
            maxOrderNotional: maxOrderNotional,
            dailyCap: dailyCap,
            maxOrdersPerDay: maxOrdersPerDay,
            maxLeverage: maxLeverage,
            expiresAt: 0,
            confirmAbove: confirmAbove
        });
        if (flags & 0x20 != 0 && l.dailyCap < l.maxOrderNotional) l.dailyCap = l.maxOrderNotional;
        if (flags & 0x80 != 0) {
            if (flags & 0x01 != 0) l.maxOrderNotional = 0;
            if (flags & 0x02 != 0) l.dailyCap = 0;
            if (flags & 0x04 != 0) l.maxOrdersPerDay = 0;
            if (flags & 0x08 != 0) l.maxLeverage = 0;
        }
        uint256 t = block.timestamp;
        uint256 expiry = flags & 0x40 != 0 ? t - bound(expiryOffset, 0, t) : t + bound(expiryOffset, 0, 365 days);
        // casting to uint64 cannot truncate: block time stays far below 2**64 here, and the offset is bounded
        // forge-lint: disable-next-line(unsafe-typecast)
        l.expiresAt = uint64(expiry);

        bytes memory err = LimitsRules.expectedError(l, block.timestamp);
        vm.prank(OWNER);
        try GUARD.setLimits(l) {
            if (err.length != 0) mismatches++;
            accepted++;
            lastSetAt = block.timestamp;
            expectedHash = keccak256(abi.encode(l));
        } catch (bytes memory reason) {
            if (err.length == 0) mismatches++;
            else if (keccak256(reason) != keccak256(err)) wrongErrors++;
            refused++;
        }
    }

    function warp(uint256 secondsAhead) external {
        skip(bound(secondsAhead, 1, 30 days));
    }
}

/// forge-config: default.invariant.depth = 128
contract LimitsU17InvariantTest is GuardFixture {
    LimitsHandler internal handler;

    function setUp() public override {
        super.setUp();
        handler = new LimitsHandler(guard, owner);
        targetContract(address(handler));
    }

    function invariant_U17_RefusedExactlyWhenTheLimitsDoNotFit() public view {
        assertEq(handler.mismatches(), 0, "accepted or refused against the reference");
        assertEq(handler.wrongErrors(), 0, "refused with the wrong error");
    }

    function invariant_U17_StoredLimitsAlwaysFitTogether() public view {
        assertTrue(LimitsRules.fitTogether(guard.limits()));
    }

    function invariant_U17_StoredExpiryWasInTheFutureWhenSet() public view {
        assertGt(guard.limits().expiresAt, handler.lastSetAt());
    }

    function invariant_U17_ARefusalChangesNothing() public view {
        assertEq(keccak256(abi.encode(guard.limits())), handler.expectedHash());
    }
}
