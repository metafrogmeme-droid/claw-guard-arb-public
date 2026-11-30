// SPDX-License-Identifier: MIT
// Written with AI help. Prototype. Not audited.
pragma solidity 0.8.39;

import {Limits} from "../src/ClawGuardTypes.sol";

/// @title Deploy-time guards
/// @notice Checks every deploy runs before it broadcasts anything (CLAUDE.md §5 rule 1; owner
///         decisions Q4, Q13, Q14, Q4b in docs/OPEN_QUESTIONS.md):
///         - only Arbitrum Sepolia (421614) and anvil (31337), plus Arbitrum One (42161) when
///           MAINNET_GO=yes and not in CI. Every other chain is refused.
///         - on 42161 the test token can never be named or symbol'd USDC (or "USD Coin").
///         - owner, agent and guardian are three different, non-zero addresses.
///         - on 42161 the team wallet that ownership moves to is set and is none of the demo keys.
///         - the rules fit together (review K1): every cap, limit, expiry and market size is non-zero,
///           the per-order and per-transfer caps fit in the daily cap, the confirm threshold is under
///           the per-order cap, and every receiver is non-zero and none of the role addresses.
///           On-chain, ClawGuard checks the limits part too (setLimits and the constructor, U17) and refuses
///           the agent as a receiver (U25, review Z2); the transfer cap, the market sizes, the threshold and
///           the other role addresses are checked here at deploy time only (docs/THREAT_MODEL.md T31).
/// @dev Pure functions only: the same checks run in tests without touching the environment.
library DeployGuards {
    uint256 internal constant ARBITRUM_ONE = 42_161;
    uint256 internal constant ARBITRUM_SEPOLIA = 421_614;
    uint256 internal constant ANVIL = 31_337;

    string internal constant MAINNET_TOKEN_NAME = "Claw Guard Test Token";
    string internal constant MAINNET_TOKEN_SYMBOL = "cgTEST";
    string internal constant TEST_TOKEN_NAME = "Mock USDC";
    string internal constant TEST_TOKEN_SYMBOL = "mUSDC";
    uint8 internal constant TOKEN_DECIMALS = 6;

    // The ASCII bytes of u-s-d-space-c-o-i-n, lowercase. Written as hex so copy-lint does not read a
    // detection pattern as user-facing copy.
    bytes internal constant USD_COIN = hex"75736420636f696e";

    error ChainNotAllowed(uint256 chainId);
    error MainnetGoMissing();
    error MainnetInCi();
    error UsdcTokenOnMainnet(string name, string symbol);
    error ZeroAddress();
    error RolesNotDistinct();
    error TeamWalletMissing();
    error TeamWalletIsDemoKey(address teamWallet);
    error RuleIsZero(string rule);
    error OrderCapAboveDailyCap(uint256 maxOrderNotional, uint256 dailyCap);
    error TransferCapAboveDailyCap(uint256 maxPerTransfer, uint256 dailyCap);
    error ConfirmThresholdNotBelowOrderCap(uint256 confirmAbove, uint256 maxOrderNotional);
    error BadReceiver(address receiver);
    error RpcChainMismatch(uint256 rpcChainId, uint256 scriptChainId);
    error RpcChainIdUnreadable();

    /// @return isMainnet true only for Arbitrum One, which needs `mainnetGo` and refuses CI.
    function checkChain(uint256 chainId, bool mainnetGo, bool inCi) internal pure returns (bool isMainnet) {
        if (chainId == ARBITRUM_SEPOLIA || chainId == ANVIL) return false;
        if (chainId != ARBITRUM_ONE) revert ChainNotAllowed(chainId);
        if (inCi) revert MainnetInCi();
        if (!mainnetGo) revert MainnetGoMissing();
        return true;
    }

    /// @notice The test token for a chain: cgTEST on Arbitrum One, Mock USDC on test networks.
    function tokenFor(uint256 chainId) internal pure returns (string memory name, string memory symbol) {
        if (chainId == ARBITRUM_ONE) return (MAINNET_TOKEN_NAME, MAINNET_TOKEN_SYMBOL);
        return (TEST_TOKEN_NAME, TEST_TOKEN_SYMBOL);
    }

    /// @notice On Arbitrum One, refuse any token whose name or symbol contains "usdc" (any case)
    ///         or whose name contains "usd coin". Test networks are not restricted.
    function checkTokenNaming(uint256 chainId, string memory name, string memory symbol) internal pure {
        if (chainId != ARBITRUM_ONE) return;
        if (
            _containsCi(bytes(name), "usdc") || _containsCi(bytes(symbol), "usdc") || _containsCi(bytes(name), USD_COIN)
        ) {
            revert UsdcTokenOnMainnet(name, symbol);
        }
    }

    function checkRoles(address owner, address agent, address guardian) internal pure {
        if (owner == address(0) || agent == address(0) || guardian == address(0)) revert ZeroAddress();
        if (owner == agent || owner == guardian || agent == guardian) revert RolesNotDistinct();
    }

    function checkTeamWallet(address teamWallet, address owner, address agent, address guardian) internal pure {
        if (teamWallet == address(0)) revert TeamWalletMissing();
        if (teamWallet == owner || teamWallet == agent || teamWallet == guardian) {
            revert TeamWalletIsDemoKey(teamWallet);
        }
    }

    /// @notice Review F1: `forge script --chain <id>` overrides block.chainid, so every check above
    ///         could run against the wrong chain. The deploy compares it with the chain id the RPC
    ///         itself reports (eth_chainId) and refuses any difference, before any broadcast.
    function checkRpcChain(uint256 rpcChainId, uint256 scriptChainId) internal pure {
        if (rpcChainId != scriptChainId) revert RpcChainMismatch(rpcChainId, scriptChainId);
    }

    /// @notice The eth_chainId result as forge's vm.rpc returns it: the big-endian bytes of the number.
    function decodeChainId(bytes memory raw) internal pure returns (uint256 id) {
        if (raw.length == 0 || raw.length > 32) revert RpcChainIdUnreadable();
        for (uint256 i = 0; i < raw.length; i++) {
            id = (id << 8) | uint8(raw[i]);
        }
    }

    /// @notice Review K1: the deploy refuses rules that do not fit together, before any broadcast.
    /// @param teamWallet address(0) on test networks (no ownership move); checked only when set.
    function checkRules(
        Limits memory l,
        uint64 expiresIn,
        uint128 maxPerTransfer,
        uint128[] memory maxSizes,
        address[] memory receivers,
        address owner,
        address agent,
        address guardian,
        address teamWallet
    ) internal pure {
        _checkNonZero(l, expiresIn, maxPerTransfer, maxSizes);
        _checkCapsFit(l, maxPerTransfer);
        _checkReceivers(receivers, owner, agent, guardian, teamWallet);
    }

    function _checkNonZero(Limits memory l, uint64 expiresIn, uint128 maxPerTransfer, uint128[] memory maxSizes)
        private
        pure
    {
        if (l.maxOrderNotional == 0) revert RuleIsZero("maxOrderNotional");
        if (l.dailyCap == 0) revert RuleIsZero("dailyCap");
        if (l.maxOrdersPerDay == 0) revert RuleIsZero("maxOrdersPerDay");
        if (l.maxLeverage == 0) revert RuleIsZero("maxLeverage");
        if (expiresIn == 0) revert RuleIsZero("expiresInSeconds");
        if (maxPerTransfer == 0) revert RuleIsZero("maxPerTransfer");
        for (uint256 i = 0; i < maxSizes.length; i++) {
            if (maxSizes[i] == 0) revert RuleIsZero("market maxSize");
        }
    }

    function _checkCapsFit(Limits memory l, uint128 maxPerTransfer) private pure {
        if (l.maxOrderNotional > l.dailyCap) revert OrderCapAboveDailyCap(l.maxOrderNotional, l.dailyCap);
        if (maxPerTransfer > l.dailyCap) revert TransferCapAboveDailyCap(maxPerTransfer, l.dailyCap);
        if (l.confirmAbove >= l.maxOrderNotional) {
            revert ConfirmThresholdNotBelowOrderCap(l.confirmAbove, l.maxOrderNotional);
        }
    }

    function _checkReceivers(
        address[] memory receivers,
        address owner,
        address agent,
        address guardian,
        address teamWallet
    ) private pure {
        for (uint256 i = 0; i < receivers.length; i++) {
            address r = receivers[i];
            bool isRole = r == owner || r == agent || r == guardian || (teamWallet != address(0) && r == teamWallet);
            if (r == address(0) || isRole) revert BadReceiver(r);
        }
    }

    /// @dev Case-insensitive (ASCII) substring search; `needle` must be lowercase.
    function _containsCi(bytes memory haystack, bytes memory needle) private pure returns (bool) {
        if (needle.length == 0 || haystack.length < needle.length) return needle.length == 0;
        for (uint256 i = 0; i + needle.length <= haystack.length; i++) {
            uint256 j = 0;
            while (j < needle.length && _lower(haystack[i + j]) == needle[j]) j++;
            if (j == needle.length) return true;
        }
        return false;
    }

    function _lower(bytes1 c) private pure returns (bytes1) {
        return (c >= 0x41 && c <= 0x5A) ? bytes1(uint8(c) + 32) : c;
    }
}
