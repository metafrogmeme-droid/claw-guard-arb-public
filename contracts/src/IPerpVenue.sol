// SPDX-License-Identifier: MIT
// Written with AI help. Prototype. Not audited.
pragma solidity 0.8.39;

import {Order} from "./ClawGuardTypes.sol";

/// @title The venue an allowed order is sent to (MockPerpVenue in the demo).
interface IPerpVenue {
    function submitOrder(uint256 id, Order calldata order) external;
}
