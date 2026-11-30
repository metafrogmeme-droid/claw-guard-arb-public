// SPDX-License-Identifier: MIT
// Written with AI help. Prototype. Not audited.
pragma solidity 0.8.39;

import {Script, console2} from "forge-std/Script.sol";
import {SafeCast} from "@openzeppelin/contracts/utils/math/SafeCast.sol";
import {DeployGuards} from "./DeployGuards.sol";
import {ClawGuard} from "../src/ClawGuard.sol";
import {MockPerpVenue} from "../src/MockPerpVenue.sol";
import {PolicyEngineSol} from "../src/PolicyEngineSol.sol";
import {TestToken} from "../src/TestToken.sol";
import {Limits, MarketRule, TokenRule} from "../src/ClawGuardTypes.sol";

/// @title Deploy
/// @notice The one deploy path for anvil, Arbitrum Sepolia and (owner-run only) Arbitrum One.
///         1. Every guard in DeployGuards runs first (chain, MAINNET_GO, CI, roles, token name,
///            team wallet); nothing is broadcast before they pass.
///         2. As the owner key: policy engine, ClawGuard, MockPerpVenue, test token; then the rules
///            from RULES_FILE (markets, token cap, receivers), and the vault is funded.
///         3. Arbitrum One only: transferOwnership(TEAM_WALLET), step 1 of the two-step transfer.
///         4. The addresses go to deployments/<chainId>.json (or DEPLOYMENT_OUT).
///         Arbitrum One runs only on the owner's operator computer with MAINNET_GO=yes, never in CI
///         and never by the coding agent (docs/VERIFY.md).
/// @dev Env: OWNER_PRIVATE_KEY (deployer = owner), AGENT_ADDRESS, GUARDIAN_ADDRESS, optional
///      OWNER_ADDRESS (must match the key), TEAM_WALLET (Arbitrum One), MAINNET_GO, CI, RULES_FILE
///      (default ../demo/rules.json), DEPLOYMENT_OUT. Usage on a test network:
///      forge script script/Deploy.s.sol --rpc-url $ARBITRUM_SEPOLIA_RPC_URL --broadcast
contract Deploy is Script {
    struct Config {
        uint256 chainId;
        bool mainnetGo;
        bool inCi;
        address owner;
        address agent;
        address guardian;
        address teamWallet;
    }

    struct Plan {
        bool isMainnet;
        string tokenName;
        string tokenSymbol;
        uint8 tokenDecimals;
        /// @dev Arbitrum One only: step 1 of the two-step ownership transfer. address(0) elsewhere.
        address transferOwnershipTo;
    }

    struct MarketConfig {
        bytes32 name;
        uint128 maxSize;
    }

    /// @notice The rules file, in base units (sizes 1e-8, quote 1e-6, token raw units).
    struct DemoRules {
        MarketConfig[] markets;
        Limits limits; // expiresAt is set at deploy time: block.timestamp + expiresIn
        uint64 expiresIn;
        uint128 maxPerTransfer;
        address[] receivers;
        uint256 vaultFunding;
    }

    struct Deployment {
        uint256 chainId;
        address owner;
        address engine;
        address guard;
        address venue;
        address token;
    }

    error OwnerKeyMismatch(address declared, address fromKey);
    error BadMarketName(string name);
    error NoMarkets();
    error ChainMismatch(uint256 configured, uint256 actual);

    function run() external returns (Deployment memory d) {
        uint256 ownerKey = vm.envUint("OWNER_PRIVATE_KEY");
        address owner = vm.rememberKey(ownerKey);
        address declared = _envAddress("OWNER_ADDRESS");
        if (declared != address(0) && declared != owner) revert OwnerKeyMismatch(declared, owner);
        Config memory c = Config({
            chainId: block.chainid,
            mainnetGo: keccak256(bytes(vm.envOr("MAINNET_GO", string("")))) == keccak256("yes"),
            inCi: bytes(vm.envOr("CI", string(""))).length > 0,
            owner: owner,
            agent: _envAddress("AGENT_ADDRESS"),
            guardian: _envAddress("GUARDIAN_ADDRESS"),
            teamWallet: _envAddress("TEAM_WALLET")
        });
        Plan memory p = plan(c);
        // Review F1: the chain every check above used must be the chain the RPC really serves.
        checkRpcChain(DeployGuards.decodeChainId(vm.rpc("eth_chainId", "[]")), block.chainid);
        string memory rulesFile = vm.envOr("RULES_FILE", string.concat(vm.projectRoot(), "/../demo/rules.json"));
        DemoRules memory r = parseRules(vm.readFile(rulesFile));
        checkRules(c, r); // review K1, before anything is sent

        d = _deploy(c, r);

        string memory out = vm.envOr(
            "DEPLOYMENT_OUT", string.concat(vm.projectRoot(), "/../deployments/", vm.toString(block.chainid), ".json")
        );
        _writeDeployment(d, out);
        console2.log("chain", block.chainid, p.isMainnet ? "(Arbitrum One)" : "(test network)");
        console2.log("guard", d.guard);
        console2.log("token", p.tokenName, p.tokenSymbol, d.token);
        if (p.isMainnet) console2.log("ownership moves to (two-step, pending)", p.transferOwnershipTo);
    }

    /// @notice Every check, with no environment access: the tests call this directly.
    function plan(Config memory c) public pure returns (Plan memory p) {
        p.isMainnet = DeployGuards.checkChain(c.chainId, c.mainnetGo, c.inCi);
        DeployGuards.checkRoles(c.owner, c.agent, c.guardian);
        (p.tokenName, p.tokenSymbol) = DeployGuards.tokenFor(c.chainId);
        checkToken(c.chainId, p.tokenName, p.tokenSymbol);
        p.tokenDecimals = DeployGuards.TOKEN_DECIMALS;
        if (p.isMainnet) {
            DeployGuards.checkTeamWallet(c.teamWallet, c.owner, c.agent, c.guardian);
            p.transferOwnershipTo = c.teamWallet;
        }
    }

    /// @notice Review F1: the chain id the RPC reports must be the one the script runs with.
    function checkRpcChain(uint256 rpcChainId, uint256 scriptChainId) public pure {
        DeployGuards.checkRpcChain(rpcChainId, scriptChainId);
    }

    /// @notice Review F1: decodes the eth_chainId bytes from vm.rpc (exposed for the tests).
    function decodeChainId(bytes memory raw) public pure returns (uint256) {
        return DeployGuards.decodeChainId(raw);
    }

    /// @notice Review K1: the rules must fit together (DeployGuards.checkRules). Called after the rules
    ///         file is read and again right before the broadcast. The team wallet is checked only on
    ///         Arbitrum One, where ownership moves to it.
    function checkRules(Config memory c, DemoRules memory r) public pure {
        uint128[] memory sizes = new uint128[](r.markets.length);
        for (uint256 i = 0; i < r.markets.length; i++) {
            sizes[i] = r.markets[i].maxSize;
        }
        address team = c.chainId == DeployGuards.ARBITRUM_ONE ? c.teamWallet : address(0);
        DeployGuards.checkRules(
            r.limits, r.expiresIn, r.maxPerTransfer, sizes, r.receivers, c.owner, c.agent, c.guardian, team
        );
    }

    /// @notice The token naming rule; called again on the real token arguments right before deploy.
    function checkToken(uint256 chainId, string memory name, string memory symbol) public pure {
        DeployGuards.checkTokenNaming(chainId, name, symbol);
    }

    // slither-disable-start calls-loop -- off-chain deploy script: a failing call must abort the whole deploy (docs/AUDIT.md S4)
    /// @notice Deploys and configures everything as `c.owner`. Runs every check in `plan` itself, so
    ///         it can never be reached with an unchecked config, and checks the token name against
    ///         the chain it really runs on.
    /// @dev Internal on purpose (second-opinion review N2 on 5854d11): as a public function, a caller
    ///      could reach it with `forge script --sig "deploy(...)"` and a Config claiming mainnetGo=true
    ///      and inCi=false, skipping run()'s reading of MAINNET_GO and CI from the environment. The only
    ///      entry point is run(); tests reach this through a harness that exists only in contracts/test.
    function _deploy(Config memory c, DemoRules memory r) internal returns (Deployment memory d) {
        Plan memory p = plan(c);
        if (c.chainId != block.chainid) revert ChainMismatch(c.chainId, block.chainid);
        checkToken(block.chainid, p.tokenName, p.tokenSymbol);
        checkRules(c, r);
        Limits memory limits = r.limits;
        limits.expiresAt = SafeCast.toUint64(block.timestamp + r.expiresIn);

        vm.startBroadcast(c.owner);
        PolicyEngineSol engine = new PolicyEngineSol();
        ClawGuard guard = new ClawGuard(c.owner, c.agent, c.guardian, address(engine), limits);
        MockPerpVenue venue = new MockPerpVenue(address(guard));
        TestToken token = new TestToken(p.tokenName, p.tokenSymbol, c.owner);
        guard.setVenue(address(venue));
        for (uint256 i = 0; i < r.markets.length; i++) {
            guard.setMarket(r.markets[i].name, MarketRule({listed: true, maxSize: r.markets[i].maxSize}));
        }
        guard.setToken(address(token), TokenRule({listed: true, maxPerTransfer: r.maxPerTransfer}));
        for (uint256 i = 0; i < r.receivers.length; i++) {
            guard.setReceiver(r.receivers[i], true);
        }
        if (r.vaultFunding > 0) token.mint(address(guard), r.vaultFunding);
        if (p.isMainnet) guard.transferOwnership(p.transferOwnershipTo);
        vm.stopBroadcast();

        d = Deployment({
            chainId: block.chainid,
            owner: c.owner,
            engine: address(engine),
            guard: address(guard),
            venue: address(venue),
            token: address(token)
        });
    }

    // slither-disable-end calls-loop

    // slither-disable-start calls-loop -- off-chain deploy script: a failing call must abort the whole deploy (docs/AUDIT.md S4)
    /// @notice Reads the rules file (see demo/rules.json). Values are strings or numbers in base
    ///         units; every one is range-checked (SafeCast), so a bad file fails before any broadcast.
    function parseRules(string memory json) public view returns (DemoRules memory r) {
        uint256 n = 0;
        while (vm.keyExistsJson(json, string.concat(".markets[", vm.toString(n), "]"))) n++;
        if (n == 0) revert NoMarkets();
        r.markets = new MarketConfig[](n);
        for (uint256 i = 0; i < n; i++) {
            string memory key = string.concat(".markets[", vm.toString(i), "]");
            string memory name = vm.parseJsonString(json, string.concat(key, ".name"));
            r.markets[i] = MarketConfig({
                name: _marketName(name),
                maxSize: SafeCast.toUint128(vm.parseJsonUint(json, string.concat(key, ".maxSize")))
            });
        }
        r.limits = Limits({
            maxOrderNotional: SafeCast.toUint128(vm.parseJsonUint(json, ".maxOrderNotional")),
            dailyCap: SafeCast.toUint128(vm.parseJsonUint(json, ".dailyCap")),
            maxOrdersPerDay: SafeCast.toUint32(vm.parseJsonUint(json, ".maxOrdersPerDay")),
            maxLeverage: SafeCast.toUint8(vm.parseJsonUint(json, ".maxLeverage")),
            expiresAt: 0,
            confirmAbove: SafeCast.toUint128(vm.parseJsonUint(json, ".confirmAbove"))
        });
        r.expiresIn = SafeCast.toUint64(vm.parseJsonUint(json, ".expiresInSeconds"));
        r.maxPerTransfer = SafeCast.toUint128(vm.parseJsonUint(json, ".maxPerTransfer"));
        r.receivers = vm.parseJsonAddressArray(json, ".receivers");
        r.vaultFunding = vm.parseJsonUint(json, ".vaultFunding");
    }

    // slither-disable-end calls-loop

    /// @dev 1-16 ASCII letters or digits, left-aligned in a bytes32 (the decoder's market format).
    function _marketName(string memory name) private pure returns (bytes32 out) {
        bytes memory b = bytes(name);
        if (b.length == 0 || b.length > 16) revert BadMarketName(name);
        for (uint256 i = 0; i < b.length; i++) {
            bytes1 ch = b[i];
            bool ok = (ch >= 0x30 && ch <= 0x39) || (ch >= 0x41 && ch <= 0x5A) || (ch >= 0x61 && ch <= 0x7A);
            if (!ok) revert BadMarketName(name);
        }
        // casting to bytes32 cannot truncate: the length is checked above (1-16 bytes), so it only pads
        // forge-lint: disable-next-line(unsafe-typecast)
        out = bytes32(b);
    }

    /// @dev Built with string.concat (fixed keys, checksummed addresses) instead of the vm.serialize*
    ///      helpers, whose accumulate-by-key pattern static analysis cannot follow.
    function _writeDeployment(Deployment memory d, string memory path) private {
        string memory json = string.concat(
            "{\n",
            '  "chainId": ',
            vm.toString(d.chainId),
            ",\n",
            _field("owner", d.owner, false),
            _field("engine", d.engine, false),
            _field("guard", d.guard, false),
            _field("venue", d.venue, false),
            _field("token", d.token, true),
            "}\n"
        );
        vm.writeFile(path, json);
    }

    function _field(string memory key, address value, bool last) private pure returns (string memory) {
        return string.concat('  "', key, '": "', vm.toString(value), last ? '"\n' : '",\n');
    }

    /// @dev Unset or empty is address(0) (vm.envOr would revert on an empty value).
    function _envAddress(string memory name) private view returns (address) {
        string memory raw = vm.envOr(name, string(""));
        return bytes(raw).length == 0 ? address(0) : vm.parseAddress(raw);
    }
}
