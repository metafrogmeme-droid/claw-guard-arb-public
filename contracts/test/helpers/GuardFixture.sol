// SPDX-License-Identifier: MIT
// Written with AI help. Shared setup: a guard with the demo rules, the reference engine, the mock
// venue and a funded Mock USDC vault.
pragma solidity 0.8.39;

import {Test} from "forge-std/Test.sol";
import {ClawGuard} from "../../src/ClawGuard.sol";
import {MockPerpVenue} from "../../src/MockPerpVenue.sol";
import {PolicyEngineSol} from "../../src/PolicyEngineSol.sol";
import {TestToken} from "../../src/TestToken.sol";
import {Limits, MarketRule, Order, TokenRule, Transfer} from "../../src/ClawGuardTypes.sol";

abstract contract GuardFixture is Test {
    uint128 internal constant Q = 1e6;
    uint128 internal constant BTC_UNIT = 1e8;
    bytes32 internal constant BTC = "BTC";
    bytes32 internal constant ETH = "ETH";
    bytes32 internal constant DOGE = "DOGE";
    uint64 internal constant T0 = 1_800_000_000;

    address internal owner = makeAddr("owner");
    address internal agent = makeAddr("agent");
    address internal guardian = makeAddr("guardian");
    address internal stranger = makeAddr("stranger");
    address internal receiver = address(0x1111111111111111111111111111111111111111);

    ClawGuard internal guard;
    PolicyEngineSol internal engine;
    MockPerpVenue internal venue;
    TestToken internal usdc;

    function setUp() public virtual {
        vm.warp(T0);
        engine = new PolicyEngineSol();
        guard = new ClawGuard(owner, agent, guardian, address(engine), demoLimits());
        venue = new MockPerpVenue(address(guard));
        usdc = new TestToken("Mock USDC", "mUSDC", owner);
        vm.startPrank(owner);
        guard.setVenue(address(venue));
        guard.setMarket(BTC, MarketRule({listed: true, maxSize: BTC_UNIT / 100})); // 0.01
        guard.setMarket(ETH, MarketRule({listed: true, maxSize: BTC_UNIT / 10})); // 0.1
        guard.setToken(address(usdc), TokenRule({listed: true, maxPerTransfer: 5 * Q}));
        guard.setReceiver(receiver, true);
        usdc.mint(address(guard), 100 * Q);
        vm.stopPrank();
    }

    function demoLimits() internal pure returns (Limits memory) {
        return Limits({
            maxOrderNotional: 500 * Q,
            dailyCap: 1200 * Q,
            maxOrdersPerDay: 10,
            maxLeverage: 3,
            expiresAt: T0 + 7 days,
            confirmAbove: 300 * Q
        });
    }

    /// 0.005 BTC at `price` quote units, 2x.
    function btcOrder(uint128 price) internal pure returns (Order memory) {
        return Order({
            market: BTC, isBuy: true, size: BTC_UNIT / 200, limitPrice: price * Q, leverage: 2, ownerOkRequested: false
        });
    }

    function usdcTransfer(uint128 amount) internal view returns (Transfer memory) {
        return Transfer({token: address(usdc), to: receiver, amount: amount * Q});
    }
}
