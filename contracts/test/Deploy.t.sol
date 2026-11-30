// SPDX-License-Identifier: MIT
// Written with AI help. Deploy guards: allowed chains, MAINNET_GO, CI refusal, no USDC-named token on
// Arbitrum One, distinct roles, team wallet rules.
pragma solidity 0.8.39;

import {Test} from "forge-std/Test.sol";
import {Deploy} from "../script/Deploy.s.sol";
import {DeployGuards} from "../script/DeployGuards.sol";

contract DeployTest is Test {
    Deploy internal deployer;
    address internal constant OWNER = address(0x1001);
    address internal constant AGENT = address(0x1002);
    address internal constant GUARDIAN = address(0x1003);
    address internal constant TEAM = address(0x2001);

    function setUp() public {
        deployer = new Deploy();
    }

    function _cfg(uint256 chainId, bool go, bool ci) internal pure returns (Deploy.Config memory) {
        return Deploy.Config({
            chainId: chainId, mainnetGo: go, inCi: ci, owner: OWNER, agent: AGENT, guardian: GUARDIAN, teamWallet: TEAM
        });
    }

    // --- chains ---

    function test_SepoliaAndAnvilUseMockUsdcAndNoOwnershipMove() public view {
        for (uint256 i = 0; i < 2; i++) {
            Deploy.Plan memory p = deployer.plan(_cfg(i == 0 ? 421_614 : 31_337, false, true));
            assertFalse(p.isMainnet);
            assertEq(p.tokenName, "Mock USDC");
            assertEq(p.tokenSymbol, "mUSDC");
            assertEq(p.tokenDecimals, 6);
            assertEq(p.transferOwnershipTo, address(0));
        }
    }

    function test_ArbitrumOneWithGoUsesCgTestAndMovesOwnershipToTeamWallet() public view {
        Deploy.Plan memory p = deployer.plan(_cfg(42_161, true, false));
        assertTrue(p.isMainnet);
        assertEq(p.tokenName, "Claw Guard Test Token");
        assertEq(p.tokenSymbol, "cgTEST");
        assertEq(p.transferOwnershipTo, TEAM);
    }

    function test_RevertWhen_ArbitrumOneWithoutMainnetGo() public {
        vm.expectRevert(DeployGuards.MainnetGoMissing.selector);
        deployer.plan(_cfg(42_161, false, false));
    }

    function test_RevertWhen_ArbitrumOneInCi() public {
        vm.expectRevert(DeployGuards.MainnetInCi.selector);
        deployer.plan(_cfg(42_161, true, true));
    }

    function testFuzz_RevertWhen_AnyOtherChain(uint256 chainId) public {
        vm.assume(chainId != 42_161 && chainId != 421_614 && chainId != 31_337);
        vm.expectRevert(abi.encodeWithSelector(DeployGuards.ChainNotAllowed.selector, chainId));
        deployer.plan(_cfg(chainId, true, false));
    }

    // --- token naming on Arbitrum One ---

    function test_RevertWhen_UsdcNamedTokenOnArbitrumOne() public {
        string[5] memory names = ["USD Coin", "Mock USDC", "usdc", "Bridged usd coin", "Claw Guard Test Token"];
        string[5] memory symbols = ["cgTEST", "cgTEST", "cgTEST", "cgTEST", "USDC.e"];
        for (uint256 i = 0; i < names.length; i++) {
            vm.expectRevert(abi.encodeWithSelector(DeployGuards.UsdcTokenOnMainnet.selector, names[i], symbols[i]));
            deployer.checkToken(42_161, names[i], symbols[i]);
        }
    }

    function test_UsdcNameAllowedOnTestNetworks() public view {
        deployer.checkToken(421_614, "Mock USDC", "USDC");
        deployer.checkToken(31_337, "USD Coin", "USDC");
    }

    /// @dev "usdc" in any letter case, anywhere in the symbol, is refused on Arbitrum One.
    function testFuzz_RevertWhen_UsdcInAnyCaseInSymbol(uint8 caseMask, uint8 prefixLen, uint8 suffixLen) public {
        bytes memory sym = new bytes(uint256(prefixLen % 5) + 4 + uint256(suffixLen % 5));
        for (uint256 i = 0; i < sym.length; i++) {
            sym[i] = "x";
        }
        bytes4 word = "usdc";
        for (uint256 k = 0; k < 4; k++) {
            bytes1 c = word[k];
            sym[prefixLen % 5 + k] = (caseMask >> k) & 1 == 1 ? bytes1(uint8(c) - 32) : c;
        }
        vm.expectRevert(
            abi.encodeWithSelector(DeployGuards.UsdcTokenOnMainnet.selector, "Claw Guard Test Token", string(sym))
        );
        deployer.checkToken(42_161, "Claw Guard Test Token", string(sym));
    }

    // --- roles and team wallet ---

    function test_RevertWhen_TwoRolesShareAnAddress() public {
        Deploy.Config memory c = _cfg(421_614, false, false);
        c.agent = OWNER;
        vm.expectRevert(DeployGuards.RolesNotDistinct.selector);
        deployer.plan(c);
        c = _cfg(421_614, false, false);
        c.guardian = AGENT;
        vm.expectRevert(DeployGuards.RolesNotDistinct.selector);
        deployer.plan(c);
    }

    function test_RevertWhen_RoleIsZero() public {
        Deploy.Config memory c = _cfg(421_614, false, false);
        c.guardian = address(0);
        vm.expectRevert(DeployGuards.ZeroAddress.selector);
        deployer.plan(c);
    }

    function test_RevertWhen_TeamWalletUnsetOnArbitrumOne() public {
        Deploy.Config memory c = _cfg(42_161, true, false);
        c.teamWallet = address(0);
        vm.expectRevert(DeployGuards.TeamWalletMissing.selector);
        deployer.plan(c);
    }

    function test_RevertWhen_TeamWalletIsADemoKey() public {
        address[3] memory demo = [OWNER, AGENT, GUARDIAN];
        for (uint256 i = 0; i < 3; i++) {
            Deploy.Config memory c = _cfg(42_161, true, false);
            c.teamWallet = demo[i];
            vm.expectRevert(abi.encodeWithSelector(DeployGuards.TeamWalletIsDemoKey.selector, demo[i]));
            deployer.plan(c);
        }
    }

    function test_TeamWalletNotNeededOnTestNetworks() public view {
        Deploy.Config memory c = _cfg(421_614, false, false);
        c.teamWallet = address(0);
        assertEq(deployer.plan(c).transferOwnershipTo, address(0));
    }
}
