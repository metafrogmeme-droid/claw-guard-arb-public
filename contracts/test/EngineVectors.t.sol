// SPDX-License-Identifier: MIT
// Prototype. Not audited.
pragma solidity 0.8.39;

import {Test} from "forge-std/Test.sol";
import {IPolicyEngine} from "../src/IPolicyEngine.sol";
import {PolicyEngineSol} from "../src/PolicyEngineSol.sol";
import {Context, Limits, MarketRule, Order, TokenRule, Transfer} from "../src/ClawGuardTypes.sol";

/// @notice M6 6.2: every shared engine vector (test/fixtures/engine_vectors.json, generated from the
///         TypeScript model by `npm --prefix offchain run gen-vectors`) through PolicyEngineSol. The
///         Stylus engine runs the same file (stylus/policy-engine) and must give identical answers.
contract EngineVectorsTest is Test {
    PolicyEngineSol private engine;
    string private json;

    function setUp() public {
        engine = new PolicyEngineSol();
        json = vm.readFile(string.concat(vm.projectRoot(), "/test/fixtures/engine_vectors.json"));
    }

    function test_EveryVector_PolicyEngineSol() public view {
        // Each column parsed once: re-parsing the whole file per vector costs too much gas.
        string[] memory kinds = vm.parseJsonStringArray(json, ".kind");
        bytes[] memory inputs = vm.parseJsonBytesArray(json, ".input");
        string[] memory expects = vm.parseJsonStringArray(json, ".expect");
        string[] memory notes = vm.parseJsonStringArray(json, ".note");
        uint256 count = vm.parseJsonUint(json, ".count");
        assertEq(kinds.length, count, "count matches");
        assertGe(count, 200, "at least 200 vectors");

        uint256 invalid;
        for (uint256 i = 0; i < count; i++) {
            (bool ok, bytes memory got) = _run(kinds[i], inputs[i]);
            string memory label = string.concat("vector ", vm.toString(i), ": ", notes[i]);
            if (keccak256(bytes(expects[i])) == keccak256("invalid")) {
                assertFalse(ok, label);
                assertEq(got, abi.encodeWithSelector(IPolicyEngine.InvalidProposal.selector), label);
                invalid++;
            } else {
                assertTrue(ok, label);
                assertEq(got, vm.parseBytes(expects[i]), label);
            }
        }
        assertGt(invalid, 0, "the vectors include invalid proposals");
    }

    function _run(string memory kind, bytes memory input) private view returns (bool ok, bytes memory got) {
        if (keccak256(bytes(kind)) == keccak256("order")) {
            (Order memory o, MarketRule memory m, Limits memory l, Context memory c) =
                abi.decode(input, (Order, MarketRule, Limits, Context));
            return address(engine).staticcall(abi.encodeCall(IPolicyEngine.checkOrder, (o, m, l, c)));
        }
        (Transfer memory t, TokenRule memory k, bool listed, Limits memory l2, Context memory c2) =
            abi.decode(input, (Transfer, TokenRule, bool, Limits, Context));
        return address(engine).staticcall(abi.encodeCall(IPolicyEngine.checkTransfer, (t, k, listed, l2, c2)));
    }
}
