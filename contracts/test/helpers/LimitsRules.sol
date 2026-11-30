// SPDX-License-Identifier: MIT
// Written with AI help. The reference for owner decision U17 (docs/THREAT_MODEL.md T31): which limits
// fit together, and the exact error ClawGuard must give for the first rule a set of limits breaks.
// Kept apart from ClawGuard on purpose, so the tests check the contract against an independent copy.
pragma solidity 0.8.39;

import {IClawGuard} from "../../src/IClawGuard.sol";
import {Limits} from "../../src/ClawGuardTypes.sol";

library LimitsRules {
    /// @return "" when the limits fit together at `blockTime`, else the revert data of the first broken rule.
    function expectedError(Limits memory l, uint256 blockTime) internal pure returns (bytes memory) {
        if (l.maxOrderNotional == 0) return zero("maxOrderNotional");
        if (l.dailyCap == 0) return zero("dailyCap");
        if (l.maxOrdersPerDay == 0) return zero("maxOrdersPerDay");
        if (l.maxLeverage == 0) return zero("maxLeverage");
        if (l.maxOrderNotional > l.dailyCap) {
            return abi.encodeWithSelector(IClawGuard.OrderCapAboveDailyCap.selector, l.maxOrderNotional, l.dailyCap);
        }
        if (l.expiresAt <= blockTime) {
            // casting to uint64 cannot truncate in these tests: block time stays below 2**64
            // forge-lint: disable-next-line(unsafe-typecast)
            return abi.encodeWithSelector(IClawGuard.ExpiryNotInFuture.selector, l.expiresAt, uint64(blockTime));
        }
        return "";
    }

    /// @notice The rules that do not depend on time; they hold for stored limits at any later block.
    function fitTogether(Limits memory l) internal pure returns (bool) {
        return l.maxOrderNotional != 0 && l.dailyCap != 0 && l.maxOrdersPerDay != 0 && l.maxLeverage != 0
            && l.maxOrderNotional <= l.dailyCap;
    }

    function zero(bytes32 name) internal pure returns (bytes memory) {
        return abi.encodeWithSelector(IClawGuard.LimitIsZero.selector, name);
    }

    function same(Limits memory a, Limits memory b) internal pure returns (bool) {
        return keccak256(abi.encode(a)) == keccak256(abi.encode(b));
    }
}
