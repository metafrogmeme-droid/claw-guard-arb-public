// SPDX-License-Identifier: MIT
// Written with AI help. Pins the numeric values of the shared enums (receipt format, SDK decoder).
pragma solidity 0.8.39;

import {Test} from "forge-std/Test.sol";
import {Kind, Outcome, ReasonCode} from "../src/ClawGuardTypes.sol";

contract ClawGuardTypesTest is Test {
    function test_KindValuesAreStable() public pure {
        assertEq(uint8(Kind.Order), 0);
        assertEq(uint8(Kind.Transfer), 1);
        assertEq(uint8(type(Kind).max), 1);
    }

    function test_OutcomeValuesAreStable() public pure {
        assertEq(uint8(Outcome.Allowed), 0);
        assertEq(uint8(Outcome.Blocked), 1);
        assertEq(uint8(Outcome.NeedsOwnerOk), 2);
        assertEq(uint8(type(Outcome).max), 2);
    }

    function test_ReasonCodeValuesAreStable() public pure {
        assertEq(uint8(ReasonCode.OK), 0);
        assertEq(uint8(ReasonCode.MARKET_NOT_LISTED), 1);
        assertEq(uint8(ReasonCode.ABOVE_ORDER_CAP), 2);
        assertEq(uint8(ReasonCode.ABOVE_DAILY_CAP), 3);
        assertEq(uint8(ReasonCode.TOO_MANY_ORDERS_TODAY), 4);
        assertEq(uint8(ReasonCode.LEVERAGE_ABOVE_LIMIT), 5);
        assertEq(uint8(ReasonCode.RECEIVER_NOT_LISTED), 6);
        assertEq(uint8(ReasonCode.TOKEN_NOT_LISTED), 7);
        assertEq(uint8(ReasonCode.ABOVE_TRANSFER_CAP), 8);
        assertEq(uint8(ReasonCode.RULES_EXPIRED), 9);
        assertEq(uint8(ReasonCode.PAUSED), 10);
        assertEq(uint8(ReasonCode.NEEDS_OWNER_OK), 11);
        assertEq(uint8(type(ReasonCode).max), 11);
    }
}
