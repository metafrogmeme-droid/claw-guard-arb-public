// SPDX-License-Identifier: MIT
// Written with AI help. Prototype. Not audited.
pragma solidity 0.8.39;

/// @title TransferLib
/// @notice ERC-20 transfer that reverts unless it clearly succeeded: the call must not revert, the
///         token must be a contract, and a returned value (if any) must be `true`. Covers tokens that
///         return nothing (USDT-style) and tokens that return false instead of reverting.
library TransferLib {
    error TokenTransferFailed(address token);

    function transferOrRevert(address token, address to, uint256 amount) internal {
        if (token.code.length == 0) revert TokenTransferFailed(token);
        // slither-disable-next-line low-level-calls
        (bool ok, bytes memory data) = token.call(abi.encodeWithSelector(0xa9059cbb, to, amount)); // transfer(address,uint256)
        if (!ok || (data.length != 0 && (data.length != 32 || !abi.decode(data, (bool))))) {
            revert TokenTransferFailed(token);
        }
    }
}
