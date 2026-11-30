// SPDX-License-Identifier: MIT
// Written with AI help. Prototype. Not audited.
pragma solidity 0.8.39;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

/// @title TestToken
/// @notice A valueless 6-decimal test token for the guard's vault. Deployed as "Mock USDC" (mUSDC)
///         on Arbitrum Sepolia and anvil, and as "Claw Guard Test Token" (cgTEST) on Arbitrum One;
///         Deploy.s.sol refuses any USDC-like name on Arbitrum One (owner decision Q14).
contract TestToken is ERC20 {
    /// @notice The only address that can mint (the deployer's choice, e.g. the owner demo key).
    address public immutable minter;

    error NotMinter();
    error ZeroMinter();

    constructor(string memory name_, string memory symbol_, address minter_) ERC20(name_, symbol_) {
        if (minter_ == address(0)) revert ZeroMinter();
        minter = minter_;
    }

    function decimals() public pure override returns (uint8) {
        return 6;
    }

    function mint(address to, uint256 amount) external {
        if (msg.sender != minter) revert NotMinter();
        _mint(to, amount);
    }
}
