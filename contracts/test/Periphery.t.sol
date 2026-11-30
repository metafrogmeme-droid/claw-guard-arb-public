// SPDX-License-Identifier: MIT
// Written with AI help. TransferLib, MockPerpVenue, TestToken.
pragma solidity 0.8.39;

import {Test} from "forge-std/Test.sol";
import {MockPerpVenue} from "../src/MockPerpVenue.sol";
import {TestToken} from "../src/TestToken.sol";
import {TransferLib} from "../src/TransferLib.sol";
import {Order} from "../src/ClawGuardTypes.sol";

contract TransferLibHarness {
    function send(address token, address to, uint256 amount) external {
        TransferLib.transferOrRevert(token, to, amount);
    }
}

/// Returns false instead of reverting.
contract FalseToken {
    function transfer(address, uint256) external pure returns (bool) {
        return false;
    }
}

/// Returns nothing (USDT-style).
contract SilentToken {
    mapping(address => uint256) public balanceOf;

    function transfer(address to, uint256 amount) external {
        balanceOf[to] += amount;
    }
}

/// Returns 64 bytes.
contract OddToken {
    function transfer(address, uint256) external pure returns (uint256, uint256) {
        return (1, 1);
    }
}

contract PeripheryTest is Test {
    TransferLibHarness internal lib = new TransferLibHarness();
    address internal to = makeAddr("to");

    function test_TransferLib_StandardToken() public {
        TestToken t = new TestToken("Mock USDC", "mUSDC", address(this));
        t.mint(address(lib), 10);
        lib.send(address(t), to, 7);
        assertEq(t.balanceOf(to), 7);
    }

    function test_TransferLib_TokenWithoutReturnValue() public {
        SilentToken t = new SilentToken();
        lib.send(address(t), to, 3);
        assertEq(t.balanceOf(to), 3);
    }

    function test_RevertWhen_TransferLib_TokenReturnsFalse() public {
        FalseToken t = new FalseToken();
        vm.expectRevert(abi.encodeWithSelector(TransferLib.TokenTransferFailed.selector, address(t)));
        lib.send(address(t), to, 1);
    }

    function test_RevertWhen_TransferLib_OddReturnData() public {
        OddToken t = new OddToken();
        vm.expectRevert(abi.encodeWithSelector(TransferLib.TokenTransferFailed.selector, address(t)));
        lib.send(address(t), to, 1);
    }

    function test_RevertWhen_TransferLib_NotAContract() public {
        vm.expectRevert(abi.encodeWithSelector(TransferLib.TokenTransferFailed.selector, to));
        lib.send(to, to, 1);
    }

    function test_RevertWhen_TransferLib_TokenReverts() public {
        TestToken t = new TestToken("Mock USDC", "mUSDC", address(this));
        vm.expectRevert(abi.encodeWithSelector(TransferLib.TokenTransferFailed.selector, address(t)));
        lib.send(address(t), to, 1); // no balance: the ERC20 call reverts
    }

    function test_VenueAcceptsOnlyItsGuard() public {
        address guard = makeAddr("guard");
        MockPerpVenue v = new MockPerpVenue(guard);
        Order memory o =
            Order({market: "BTC", isBuy: true, size: 1, limitPrice: 1, leverage: 1, ownerOkRequested: false});
        vm.expectRevert(MockPerpVenue.NotGuard.selector);
        v.submitOrder(0, o);
        vm.prank(guard);
        vm.expectEmit(address(v));
        emit MockPerpVenue.OrderAccepted(0, "BTC", true, 1, 1, 1);
        v.submitOrder(0, o);
        assertEq(v.ordersAccepted(), 1);
        vm.expectRevert(MockPerpVenue.ZeroGuard.selector);
        new MockPerpVenue(address(0));
    }

    function test_TestTokenHasSixDecimalsAndOneMinter() public {
        TestToken t = new TestToken("Claw Guard Test Token", "cgTEST", address(this));
        assertEq(t.decimals(), 6);
        assertEq(t.symbol(), "cgTEST");
        vm.prank(to);
        vm.expectRevert(TestToken.NotMinter.selector);
        t.mint(to, 1);
        vm.expectRevert(TestToken.ZeroMinter.selector);
        new TestToken("x", "x", address(0));
    }
}
