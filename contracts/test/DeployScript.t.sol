// SPDX-License-Identifier: MIT
// Written with AI help. Deploy.s.sol end to end: the rules file, the full deployment on a test
// network and on (simulated) Arbitrum One, and that the deployed guard works.
pragma solidity 0.8.39;

import {Test} from "forge-std/Test.sol";
import {Deploy} from "../script/Deploy.s.sol";
import {DeployGuards} from "../script/DeployGuards.sol";
import {ClawGuard} from "../src/ClawGuard.sol";
import {MockPerpVenue} from "../src/MockPerpVenue.sol";
import {TestToken} from "../src/TestToken.sol";
import {Order, Outcome, ReasonCode, Transfer} from "../src/ClawGuardTypes.sol";

/// Test-only door to Deploy._deploy (review N2): the script itself exposes only run().
contract DeployHarness is Deploy {
    function deployForTest(Config memory c, DemoRules memory r) external returns (Deployment memory) {
        return _deploy(c, r);
    }
}

contract DeployScriptTest is Test {
    DeployHarness internal deployer;
    string internal rulesJson;
    /// demo/rules.json, read in setUp: its absolute path differs per machine, and reading it inside a
    /// test would make that test's gas (and so the snapshot) depend on where the repo is checked out.
    string internal demoRulesJson;
    address internal owner = makeAddr("owner");
    address internal agent = makeAddr("agent");
    address internal guardian = makeAddr("guardian");
    address internal team = makeAddr("team");
    address internal constant RECEIVER = 0x1111111111111111111111111111111111111111;
    bytes32 internal constant BTC = "BTC";
    bytes32 internal constant ETH = "ETH";

    function setUp() public {
        deployer = new DeployHarness();
        rulesJson = vm.readFile(string.concat(vm.projectRoot(), "/test/fixtures/rules.json"));
        demoRulesJson = vm.readFile(string.concat(vm.projectRoot(), "/../demo/rules.json"));
        vm.warp(1_800_000_000);
    }

    function _cfg(uint256 chainId, bool go) internal view returns (Deploy.Config memory) {
        return Deploy.Config({
            chainId: chainId,
            mainnetGo: go,
            inCi: false,
            owner: owner,
            agent: agent,
            guardian: guardian,
            teamWallet: team
        });
    }

    function _deployOn(uint256 chainId, bool go) internal returns (Deploy.Deployment memory d) {
        vm.chainId(chainId);
        d = deployer.deployForTest(_cfg(chainId, go), deployer.parseRules(rulesJson));
    }

    // ------------------------------------------------------------------ the rules file

    function test_ParsesTheRulesFile() public view {
        Deploy.DemoRules memory r = deployer.parseRules(rulesJson);
        assertEq(r.markets.length, 2);
        assertEq(r.markets[0].name, BTC);
        assertEq(r.markets[0].maxSize, 1_000_000); // 0.01 BTC
        assertEq(r.markets[1].name, ETH);
        assertEq(r.markets[1].maxSize, 10_000_000); // 0.1 ETH
        assertEq(r.limits.maxOrderNotional, 500e6);
        assertEq(r.limits.dailyCap, 1200e6);
        assertEq(r.limits.maxOrdersPerDay, 10);
        assertEq(r.limits.maxLeverage, 3);
        assertEq(r.limits.confirmAbove, 300e6);
        assertEq(r.expiresIn, 7 days);
        assertEq(r.maxPerTransfer, 5e6);
        assertEq(r.receivers.length, 1);
        assertEq(r.receivers[0], RECEIVER);
        assertEq(r.vaultFunding, 100e6);
    }

    function test_RevertWhen_RulesFileIsBad() public {
        string memory noMarkets = vm.replace(rulesJson, "\"markets\"", "\"markes\"");
        vm.expectRevert(Deploy.NoMarkets.selector);
        deployer.parseRules(noMarkets);

        string memory badName = vm.replace(rulesJson, "\"BTC\"", "\"BTC\\nOK\"");
        vm.expectRevert(abi.encodeWithSelector(Deploy.BadMarketName.selector, "BTC\nOK"));
        deployer.parseRules(badName);

        string memory tooMuchLeverage = vm.replace(rulesJson, "\"maxLeverage\": 3", "\"maxLeverage\": 300");
        vm.expectRevert(); // SafeCast: 300 does not fit in uint8
        deployer.parseRules(tooMuchLeverage);
    }

    // ------------------------------------------------------------------ test network deployment

    function test_DeploysAndConfiguresEverythingOnSepolia() public {
        Deploy.Deployment memory d = _deployOn(421_614, false);
        ClawGuard g = ClawGuard(d.guard);
        assertEq(d.chainId, 421_614);
        assertEq(g.owner(), owner);
        assertEq(g.agent(), agent);
        assertEq(g.guardian(), guardian);
        assertEq(g.engine(), d.engine);
        assertEq(g.venue(), d.venue);
        assertEq(MockPerpVenue(d.venue).guard(), d.guard);
        assertEq(g.pendingOwner(), address(0), "no ownership move on test networks");
        assertEq(g.limits().dailyCap, 1200e6);
        assertEq(g.limits().expiresAt, block.timestamp + 7 days);
        assertTrue(g.market(BTC).listed);
        assertEq(g.market(ETH).maxSize, 10_000_000);
        assertFalse(g.market("DOGE").listed);
        assertTrue(g.isReceiver(RECEIVER));
        assertEq(g.token(d.token).maxPerTransfer, 5e6);
        TestToken t = TestToken(d.token);
        assertEq(t.symbol(), "mUSDC");
        assertEq(t.name(), "Mock USDC");
        assertEq(t.decimals(), 6);
        assertEq(t.minter(), owner);
        assertEq(t.balanceOf(d.guard), 100e6, "vault funded");
    }

    function test_DeployedGuardWorksEndToEnd() public {
        Deploy.Deployment memory d = _deployOn(31_337, false);
        ClawGuard g = ClawGuard(d.guard);
        vm.startPrank(agent);
        (, Outcome o1, ReasonCode r1) = g.proposeOrder(
            Order({market: BTC, isBuy: true, size: 500_000, limitPrice: 50_000e6, leverage: 2, ownerOkRequested: false})
        );
        (, Outcome o2,) = g.proposeTransfer(Transfer({token: d.token, to: RECEIVER, amount: 2e6}));
        (, Outcome o3, ReasonCode r3) = g.proposeOrder(
            Order({market: "DOGE", isBuy: true, size: 1, limitPrice: 1, leverage: 1, ownerOkRequested: false})
        );
        vm.stopPrank();
        assertEq(uint8(o1), uint8(Outcome.Allowed));
        assertEq(uint8(r1), uint8(ReasonCode.OK));
        assertEq(uint8(o2), uint8(Outcome.Allowed));
        assertEq(TestToken(d.token).balanceOf(RECEIVER), 2e6);
        assertEq(uint8(o3), uint8(Outcome.Blocked));
        assertEq(uint8(r3), uint8(ReasonCode.MARKET_NOT_LISTED));
        assertEq(MockPerpVenue(d.venue).ordersAccepted(), 1);
    }

    // ------------------------------------------------------------------ Arbitrum One (simulated)

    function test_ArbitrumOneDeploysCgTestAndStartsTheOwnershipMove() public {
        Deploy.Deployment memory d = _deployOn(42_161, true);
        ClawGuard g = ClawGuard(d.guard);
        assertEq(TestToken(d.token).symbol(), "cgTEST");
        assertEq(TestToken(d.token).name(), "Claw Guard Test Token");
        assertEq(g.owner(), owner, "the owner demo key stays owner until the team wallet accepts");
        assertEq(g.pendingOwner(), team);
        vm.prank(team);
        g.acceptOwnership();
        assertEq(g.owner(), team);
    }

    // ------------------------------------------------------------------ the guards still run first

    function test_RevertWhen_DeployWithoutTheGuards() public {
        Deploy.DemoRules memory r = deployer.parseRules(rulesJson);
        vm.chainId(42_161);
        vm.expectRevert(DeployGuards.MainnetGoMissing.selector);
        deployer.deployForTest(_cfg(42_161, false), r);

        vm.chainId(1);
        vm.expectRevert(abi.encodeWithSelector(DeployGuards.ChainNotAllowed.selector, 1));
        deployer.deployForTest(_cfg(1, true), r);

        Deploy.Config memory c = _cfg(421_614, false);
        c.agent = owner;
        vm.chainId(421_614);
        vm.expectRevert(DeployGuards.RolesNotDistinct.selector);
        deployer.deployForTest(c, r);
    }

    /// Review N2 (5854d11): the script has no public deploy(Config, DemoRules) any more, so
    /// `forge script --sig "deploy(...)"` with a hand-made Config cannot skip run()'s environment
    /// checks. The old selector reverts (no such function, and no fallback).
    function test_TheScriptExposesNoDeployWithAConfig() public {
        bytes4 old = bytes4(
            keccak256(
                "deploy((uint256,bool,bool,address,address,address,address),((bytes32,uint128)[],(uint128,uint128,uint32,uint8,uint64,uint128),uint64,uint128,address[],uint256))"
            )
        );
        assertEq(old, bytes4(0x92bfeeea)); // the public deploy() on 5854d11 (forge inspect)
        Deploy plain = new Deploy();
        vm.chainId(31_337);
        // A complete, valid call: the old public function would have deployed with it.
        (bool ok,) = address(plain).call(abi.encodeWithSelector(old, _cfg(31_337, false), plain.parseRules(rulesJson)));
        assertFalse(ok);
        // The same inputs through the test-only harness do deploy, so the call itself was valid.
        assertTrue(deployer.deployForTest(_cfg(31_337, false), deployer.parseRules(rulesJson)).guard != address(0));
    }

    /// The config must name the chain the deploy really runs on (no Sepolia config on Arbitrum One).
    function test_RevertWhen_ConfigChainIsNotTheRealChain() public {
        Deploy.DemoRules memory r = deployer.parseRules(rulesJson);
        vm.chainId(42_161);
        vm.expectRevert(abi.encodeWithSelector(Deploy.ChainMismatch.selector, 421_614, 42_161));
        deployer.deployForTest(_cfg(421_614, false), r);
    }

    // ------------------------------------------------------------------ run(): the real entry point

    /// @dev run() reads the environment; set every variable it uses so the result does not depend on
    ///      the shell (CI sets CI=true; it is cleared here, and the last case sets it on purpose).
    /// Relative paths (to contracts/), so the gas snapshot does not depend on where the repo is checked out.
    string internal constant MUST_NOT_EXIST = "../deployments/42161-test-must-not-exist.json";

    function _runEnv(string memory mainnetGo, string memory ci) internal {
        vm.setEnv("OWNER_PRIVATE_KEY", vm.toString(uint256(0xA11CE)));
        vm.setEnv("OWNER_ADDRESS", "");
        vm.setEnv("AGENT_ADDRESS", vm.toString(agent));
        vm.setEnv("GUARDIAN_ADDRESS", vm.toString(guardian));
        vm.setEnv("TEAM_WALLET", vm.toString(team));
        vm.setEnv("MAINNET_GO", mainnetGo);
        vm.setEnv("CI", ci);
        vm.setEnv("RULES_FILE", "test/fixtures/rules.json");
        vm.setEnv("DEPLOYMENT_OUT", MUST_NOT_EXIST);
    }

    /// Deploy.s.sol on chain 42161 without MAINNET_GO=yes stops before any broadcast or file write,
    /// and with MAINNET_GO=yes it is still refused whenever CI is set. One test on purpose: tests run
    /// in parallel and share the process environment.
    function test_RevertWhen_RunOnArbitrumOneWithoutMainnetGoOrInCi() public {
        _runEnv("", "");
        vm.chainId(42_161);
        vm.expectRevert(DeployGuards.MainnetGoMissing.selector);
        deployer.run();
        _runEnv("no", "");
        vm.expectRevert(DeployGuards.MainnetGoMissing.selector);
        deployer.run();
        _runEnv("YES", "");
        vm.expectRevert(DeployGuards.MainnetGoMissing.selector);
        deployer.run();
        _runEnv("yes", "true");
        vm.expectRevert(DeployGuards.MainnetInCi.selector);
        deployer.run();
        assertFalse(vm.exists(MUST_NOT_EXIST));
    }

    // ------------------------------------------------------------------ review K1: rules must fit together

    function _demoRules() internal view returns (Deploy.DemoRules memory) {
        return deployer.parseRules(demoRulesJson);
    }

    /// The deploy is refused with `err`, both through the deploy path and through the public check.
    /// checkRules runs in run() and again in _deploy before vm.startBroadcast, and forge script sends
    /// nothing when the script reverts. The nonce and code checks below are a cross-check only: an
    /// in-process revert would undo those anyway.
    function _expectRefused(uint256 chainId, Deploy.DemoRules memory r, bytes memory err) internal {
        vm.chainId(chainId);
        uint64 nonce = vm.getNonce(owner);
        address next = vm.computeCreateAddress(owner, nonce);
        vm.expectRevert(err);
        deployer.deployForTest(_cfg(chainId, true), r);
        assertEq(vm.getNonce(owner), nonce, "nothing sent");
        assertEq(next.code.length, 0, "nothing deployed");
        vm.expectRevert(err);
        deployer.checkRules(_cfg(chainId, true), r);
    }

    function _zero(string memory rule) internal pure returns (bytes memory) {
        return abi.encodeWithSelector(DeployGuards.RuleIsZero.selector, rule);
    }

    function test_K1_DemoRulesPass() public view {
        deployer.checkRules(_cfg(31_337, false), _demoRules());
        deployer.checkRules(_cfg(421_614, false), _demoRules());
        deployer.checkRules(_cfg(42_161, true), _demoRules());
    }

    function test_K1_RevertWhen_OrderCapIsZero() public {
        Deploy.DemoRules memory r = _demoRules();
        r.limits.maxOrderNotional = 0;
        _expectRefused(31_337, r, _zero("maxOrderNotional"));
    }

    function test_K1_RevertWhen_DailyCapIsZero() public {
        Deploy.DemoRules memory r = _demoRules();
        r.limits.dailyCap = 0;
        _expectRefused(31_337, r, _zero("dailyCap"));
    }

    function test_K1_RevertWhen_OrdersPerDayIsZero() public {
        Deploy.DemoRules memory r = _demoRules();
        r.limits.maxOrdersPerDay = 0;
        _expectRefused(31_337, r, _zero("maxOrdersPerDay"));
    }

    function test_K1_RevertWhen_LeverageIsZero() public {
        Deploy.DemoRules memory r = _demoRules();
        r.limits.maxLeverage = 0;
        _expectRefused(31_337, r, _zero("maxLeverage"));
    }

    function test_K1_RevertWhen_ExpiryIsZero() public {
        Deploy.DemoRules memory r = _demoRules();
        r.expiresIn = 0;
        _expectRefused(31_337, r, _zero("expiresInSeconds"));
    }

    function test_K1_RevertWhen_TransferCapIsZero() public {
        Deploy.DemoRules memory r = _demoRules();
        r.maxPerTransfer = 0;
        _expectRefused(31_337, r, _zero("maxPerTransfer"));
    }

    function test_K1_RevertWhen_AMarketMaxSizeIsZero() public {
        Deploy.DemoRules memory r = _demoRules();
        r.markets[1].maxSize = 0;
        _expectRefused(31_337, r, _zero("market maxSize"));
    }

    function test_K1_OrderCapAtDailyCapPasses_AboveIsRefused() public {
        Deploy.DemoRules memory r = _demoRules();
        r.limits.maxOrderNotional = r.limits.dailyCap;
        deployer.checkRules(_cfg(31_337, false), r);
        r.limits.maxOrderNotional = r.limits.dailyCap + 1;
        _expectRefused(
            31_337,
            r,
            abi.encodeWithSelector(
                DeployGuards.OrderCapAboveDailyCap.selector, r.limits.maxOrderNotional, r.limits.dailyCap
            )
        );
    }

    function test_K1_TransferCapAtDailyCapPasses_AboveIsRefused() public {
        Deploy.DemoRules memory r = _demoRules();
        r.maxPerTransfer = r.limits.dailyCap;
        deployer.checkRules(_cfg(31_337, false), r);
        r.maxPerTransfer = r.limits.dailyCap + 1;
        _expectRefused(
            31_337,
            r,
            abi.encodeWithSelector(DeployGuards.TransferCapAboveDailyCap.selector, r.maxPerTransfer, r.limits.dailyCap)
        );
    }

    function test_K1_ConfirmJustUnderOrderCapPasses_AtCapIsRefused() public {
        Deploy.DemoRules memory r = _demoRules();
        r.limits.confirmAbove = r.limits.maxOrderNotional - 1;
        deployer.checkRules(_cfg(31_337, false), r);
        r.limits.confirmAbove = r.limits.maxOrderNotional;
        _expectRefused(
            31_337,
            r,
            abi.encodeWithSelector(
                DeployGuards.ConfirmThresholdNotBelowOrderCap.selector, r.limits.confirmAbove, r.limits.maxOrderNotional
            )
        );
    }

    function test_K1_RevertWhen_AReceiverIsZeroOrARole() public {
        address[4] memory bad = [address(0), owner, agent, guardian];
        for (uint256 i = 0; i < bad.length; i++) {
            Deploy.DemoRules memory r = _demoRules();
            r.receivers[0] = bad[i];
            _expectRefused(31_337, r, abi.encodeWithSelector(DeployGuards.BadReceiver.selector, bad[i]));
        }
    }

    function test_K1_RevertWhen_AReceiverIsTheTeamWalletOnArbitrumOne() public {
        Deploy.DemoRules memory r = _demoRules();
        r.receivers[0] = team;
        _expectRefused(42_161, r, abi.encodeWithSelector(DeployGuards.BadReceiver.selector, team));
        // On a test network ownership does not move, so the team wallet is not a role there.
        deployer.checkRules(_cfg(31_337, false), r);
    }

    // ------------------------------------------------------------------ review F1: the RPC's own chain id

    function test_F1_DecodesTheChainIdBytesFromTheRpc() public view {
        assertEq(deployer.decodeChainId(hex"a4b1"), 42_161);
        assertEq(deployer.decodeChainId(hex"066eee"), 421_614);
        assertEq(deployer.decodeChainId(hex"7a69"), 31_337);
        assertEq(deployer.decodeChainId(hex"0000a4b1"), 42_161); // leading zero bytes are fine
        assertEq(deployer.decodeChainId(hex"01"), 1);
        bytes memory max = new bytes(32);
        for (uint256 i = 0; i < 32; i++) {
            max[i] = 0xff;
        }
        assertEq(deployer.decodeChainId(max), type(uint256).max); // 32 bytes is the most it takes
    }

    function test_F1_RevertWhen_ChainIdBytesAreEmptyOrTooLong() public {
        vm.expectRevert(DeployGuards.RpcChainIdUnreadable.selector);
        deployer.decodeChainId("");
        vm.expectRevert(DeployGuards.RpcChainIdUnreadable.selector);
        deployer.decodeChainId(new bytes(33));
    }

    function test_F1_SameChainPasses() public view {
        deployer.checkRpcChain(42_161, 42_161);
        deployer.checkRpcChain(421_614, 421_614);
        deployer.checkRpcChain(31_337, 31_337);
    }

    /// The review's case: an Arbitrum One RPC with `forge script --chain 421614` is refused.
    function test_F1_RevertWhen_ScriptChainIsOverriddenAwayFromArbitrumOne() public {
        vm.expectRevert(abi.encodeWithSelector(DeployGuards.RpcChainMismatch.selector, 42_161, 421_614));
        deployer.checkRpcChain(42_161, 421_614);
    }

    function testFuzz_F1_RevertWhen_ChainIdsDiffer(uint256 rpcId, uint256 scriptId) public {
        vm.assume(rpcId != scriptId);
        vm.expectRevert(abi.encodeWithSelector(DeployGuards.RpcChainMismatch.selector, rpcId, scriptId));
        deployer.checkRpcChain(rpcId, scriptId);
    }
}
