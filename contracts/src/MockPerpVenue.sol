// SPDX-License-Identifier: MIT
// Written with AI help. Prototype. Not audited. Demo only: no matching, no funds.
pragma solidity 0.8.39;

import {IPerpVenue} from "./IPerpVenue.sol";
import {Order} from "./ClawGuardTypes.sol";

/// @title MockPerpVenue
/// @notice Records orders, and accepts them only from its guard: the agent cannot reach the venue
///         directly, so every order the venue sees passed the owner's rules.
contract MockPerpVenue is IPerpVenue {
    address public immutable guard;
    uint256 public ordersAccepted;

    event OrderAccepted(
        uint256 indexed id, bytes32 indexed market, bool isBuy, uint128 size, uint128 limitPrice, uint8 leverage
    );

    error NotGuard();
    error ZeroGuard();

    constructor(address guard_) {
        if (guard_ == address(0)) revert ZeroGuard();
        guard = guard_;
    }

    function submitOrder(uint256 id, Order calldata order) external {
        if (msg.sender != guard) revert NotGuard();
        ordersAccepted += 1;
        emit OrderAccepted(id, order.market, order.isBuy, order.size, order.limitPrice, order.leverage);
    }
}
