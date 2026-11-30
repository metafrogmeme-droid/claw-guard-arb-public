# Verify the deployments

Every deployed address and transaction, with explorer links, so anyone can
check what runs where. Prototype. Not audited.

## Arbitrum Sepolia (M4)

Test network only (chain 421614). Throwaway test keys, no real funds. Anyone can repeat this.

### 1. Keys and test ETH

```bash
make keys                       # owner, agent, guardian test keys into .env (mode 600); prints addresses only
make demo-sepolia ARGS=--check  # offline checks + balances; sends nothing
```

- Only `OWNER_ADDRESS` needs test ETH from an Arbitrum Sepolia faucet
  (list: https://docs.arbitrum.io/stylus/reference/testnet-information). One run uses well under
  0.002 ETH; `--check` asks for at least 0.0075 ETH (run budget plus gas top-ups), 0.02 ETH is
  suggested for a few runs. The agent and guardian keys get a small gas top-up from the owner key
  when they run low.
- `ERR_NEEDS_FUNDS` names the address and the amount. Nothing is sent before every check passes.

### 2. Deploy and run the demo

```bash
make demo-sepolia
```

Deploys guard A and guard B with `contracts/script/Deploy.s.sol` (the same script as anvil; chain
42161 is refused without `MAINNET_GO=yes` and always in CI), runs the same story as `make demo` and
checks every decision against the plan. Expected last line:
`DEMO OK (7 allowed, 5 blocked, 1 needed your OK, pause works, agent key locked)`.
It refuses to start within 20 minutes of 00:00 UTC (the guard's daily counters reset there).
On DEMO OK it writes `deployments/421614-demo.json` and fills the table below.

### 3. Publish the sources

```bash
make verify-sepolia
```

With `ARBISCAN_API_KEY` (an Etherscan API key, v2) in `.env`, every contract is verified on
https://sepolia.arbiscan.io. Without it, the sources go to Sourcify only and Arbiscan still shows
bytecode. Constructor arguments are read back from the creation transactions.

### 4. Record

<!-- sepolia-run:start -->
Run of 2026-11-03T10:21:09.976Z on Arbitrum Sepolia (chain 421614). Result: `DEMO OK (7 allowed, 5 blocked, 1 needed your OK, pause works, agent key locked)`

### Keys (throwaway test keys from `make keys`; addresses only)

| Role | Address |
|---|---|
| owner (deployer) | [`0xeD212C94E16F3C603d4eF20D9f7ab9d8C779763a`](https://sepolia.arbiscan.io/address/0xeD212C94E16F3C603d4eF20D9f7ab9d8C779763a) |
| agent | [`0xC3340d76E30566BE56dEEdFd1CDea4B9146bc54c`](https://sepolia.arbiscan.io/address/0xC3340d76E30566BE56dEEdFd1CDea4B9146bc54c) |
| guardian | [`0x2Bb99e29589Cae19fb3B0a45ae164f06143edd3d`](https://sepolia.arbiscan.io/address/0x2Bb99e29589Cae19fb3B0a45ae164f06143edd3d) |

### Guard A

| Contract | Address | Verified source |
|---|---|---|
| ClawGuard | [`0x8C156b5005dF5c5b202fA0e4e3648552dd41896C`](https://sepolia.arbiscan.io/address/0x8C156b5005dF5c5b202fA0e4e3648552dd41896C) | [code](https://sepolia.arbiscan.io/address/0x8C156b5005dF5c5b202fA0e4e3648552dd41896C#code) |
| PolicyEngineSol | [`0x3230c0A7B3EE28E3B9332bD6Ce9622e74e972693`](https://sepolia.arbiscan.io/address/0x3230c0A7B3EE28E3B9332bD6Ce9622e74e972693) | [code](https://sepolia.arbiscan.io/address/0x3230c0A7B3EE28E3B9332bD6Ce9622e74e972693#code) |
| MockPerpVenue | [`0x3509354Cdc6eA4314cA28BFB7b5Ed6B8D1588326`](https://sepolia.arbiscan.io/address/0x3509354Cdc6eA4314cA28BFB7b5Ed6B8D1588326) | [code](https://sepolia.arbiscan.io/address/0x3509354Cdc6eA4314cA28BFB7b5Ed6B8D1588326#code) |
| TestToken ("Mock USDC", `mUSDC`) | [`0x23aFc1fa0646E73498A5CC77e95f0De4cCFc120F`](https://sepolia.arbiscan.io/address/0x23aFc1fa0646E73498A5CC77e95f0De4cCFc120F) | [code](https://sepolia.arbiscan.io/address/0x23aFc1fa0646E73498A5CC77e95f0De4cCFc120F#code) |

| Deploy transaction | What | Tx |
|---|---|---|
| 1 | create PolicyEngineSol | [`0xe3bd1228…`](https://sepolia.arbiscan.io/tx/0xe3bd122808c3f48109555ff836630cf8522fbf6e927d3ecef48f4a80ffc49faa) |
| 2 | create ClawGuard | [`0xd422ae77…`](https://sepolia.arbiscan.io/tx/0xd422ae7792dad071defe2f9455b6adbac6751cd4fab6961b9ac7c0c50ee6bfbe) |
| 3 | create MockPerpVenue | [`0x4ea338d8…`](https://sepolia.arbiscan.io/tx/0x4ea338d87b76bde5ed90318b1b39553f79cd3604fadcbb69673e8d533f2c1cfa) |
| 4 | create TestToken | [`0x5f7776e0…`](https://sepolia.arbiscan.io/tx/0x5f7776e0d4fe06ee6c7990ed3a84333739019458abe3966677fe0ea87a6d4fcb) |
| 5 | ClawGuard.setVenue | [`0x309e2e5b…`](https://sepolia.arbiscan.io/tx/0x309e2e5b278a65f489b8240ea348b433ee91dbdfb8134224b0ab7aa8d3e17b1a) |
| 6 | ClawGuard.setMarket | [`0x89789e7e…`](https://sepolia.arbiscan.io/tx/0x89789e7e1ee0f835fbd0b6433ca692a21a5cd85955f2cfee1474564c3279a79c) |
| 7 | ClawGuard.setMarket | [`0x2f45edd3…`](https://sepolia.arbiscan.io/tx/0x2f45edd3e69af0cbac886dca8de735dda5c533cfba3288aa8b9498e9fa4227e7) |
| 8 | ClawGuard.setToken | [`0xbe8d9013…`](https://sepolia.arbiscan.io/tx/0xbe8d9013f1e286caba4f7c1449913c049b78dd532eac89b4d36fa7f0733ad374) |
| 9 | ClawGuard.setReceiver | [`0xc151aff5…`](https://sepolia.arbiscan.io/tx/0xc151aff51ae5bf5205c6c8dd580ebf9cdd43a5fdb0bac436c730c2c16130041c) |
| 10 | TestToken.mint | [`0x6fc45133…`](https://sepolia.arbiscan.io/tx/0x6fc4513350a5cf69883c91208a1abe52185bfbd6b13161f4ef26b94de5c3464b) |

### Guard B

| Contract | Address | Verified source |
|---|---|---|
| ClawGuard | [`0x4c4f49d6eA3De6aFc89D81DC00D565da84985d85`](https://sepolia.arbiscan.io/address/0x4c4f49d6eA3De6aFc89D81DC00D565da84985d85) | [code](https://sepolia.arbiscan.io/address/0x4c4f49d6eA3De6aFc89D81DC00D565da84985d85#code) |
| PolicyEngineSol | [`0xbbf49225F008607523F62E0C86185Abdda41104c`](https://sepolia.arbiscan.io/address/0xbbf49225F008607523F62E0C86185Abdda41104c) | [code](https://sepolia.arbiscan.io/address/0xbbf49225F008607523F62E0C86185Abdda41104c#code) |
| MockPerpVenue | [`0xD411e2faa1DD97B373A677CeBDC6C1B3a75e17EB`](https://sepolia.arbiscan.io/address/0xD411e2faa1DD97B373A677CeBDC6C1B3a75e17EB) | [code](https://sepolia.arbiscan.io/address/0xD411e2faa1DD97B373A677CeBDC6C1B3a75e17EB#code) |
| TestToken ("Mock USDC", `mUSDC`) | [`0x1b7d155dae652ba801Ee3568298CA6502bF21879`](https://sepolia.arbiscan.io/address/0x1b7d155dae652ba801Ee3568298CA6502bF21879) | [code](https://sepolia.arbiscan.io/address/0x1b7d155dae652ba801Ee3568298CA6502bF21879#code) |

| Deploy transaction | What | Tx |
|---|---|---|
| 1 | create PolicyEngineSol | [`0xf3cc5f4d…`](https://sepolia.arbiscan.io/tx/0xf3cc5f4d2e1b3db32523843301238c2fc97a7ad1e45bdcc280f255a529af5f2c) |
| 2 | create ClawGuard | [`0x65b0c22e…`](https://sepolia.arbiscan.io/tx/0x65b0c22e2c559240bffdf704950f4d5050fede2c878b9c51a506b9c9d193b409) |
| 3 | create MockPerpVenue | [`0x7870c96a…`](https://sepolia.arbiscan.io/tx/0x7870c96abf47743579c46ec29102b663242e111497c66aafab46bc3ee5edbb46) |
| 4 | create TestToken | [`0x9bf130da…`](https://sepolia.arbiscan.io/tx/0x9bf130da1d61c53e59dd809dba2f11bd89ecfe5b9f18c0e5837c6d6ac962d4b3) |
| 5 | ClawGuard.setVenue | [`0x57f24a6d…`](https://sepolia.arbiscan.io/tx/0x57f24a6d805aea65cb517779d63789eb0cb91df8c4a6b21e0be1aa04172bf744) |
| 6 | ClawGuard.setMarket | [`0x0facdbce…`](https://sepolia.arbiscan.io/tx/0x0facdbcec4bb4dc39794cf227bfecf9d3e441ab31da6c71941672da2291f5bb0) |
| 7 | ClawGuard.setMarket | [`0xd2825e4a…`](https://sepolia.arbiscan.io/tx/0xd2825e4a79d3b23c95813b7cea7d60e1501f590f57d07529eef4cf71d2e8c550) |
| 8 | ClawGuard.setToken | [`0x770ef253…`](https://sepolia.arbiscan.io/tx/0x770ef2539c0830f0b9110f7d58e6b98d33c5f56a317d35b6a987818c6caa561f) |
| 9 | ClawGuard.setReceiver | [`0x2fb4187f…`](https://sepolia.arbiscan.io/tx/0x2fb4187f2b3a40ecc23dd778f16b80fc193eb0c576dabaa04b2d492bd94e6dc4) |
| 10 | TestToken.mint | [`0xed2b712e…`](https://sepolia.arbiscan.io/tx/0xed2b712e778311b1671bc4d0ea49c4d813e45d1454e6174391f65857db67ab8a) |

### Demo steps

| Step | Who | What | Result | Tx |
|---|---|---|---|---|
| 1 | agent | buy 0.001 BTC at 50000, 2x (guard A) | #0 Allowed: within your limits | [`0x587e6c87…`](https://sepolia.arbiscan.io/tx/0x587e6c87d327c07961b124e42752ebb130107597f330f263b1e592c095b12c96) |
| 2 | agent | buy 0.05 ETH at 3000 (guard A) | #1 Allowed: within your limits | [`0x55de4d97…`](https://sepolia.arbiscan.io/tx/0x55de4d97ba8c3ae5d72c4994e9986da201a439ebaa47374d71ebd57e609873b8) |
| 3 | agent | send 2 test tokens to your listed receiver (guard A) | #2 Allowed: within your limits | [`0xa6f7dd37…`](https://sepolia.arbiscan.io/tx/0xa6f7dd37766f818b603c89b32f2eb8910767c9b43ea92395e02fe2285ff8cf2e) |
| 4 | agent | sell 0.002 BTC at 60000 (guard A) | #3 Allowed: within your limits | [`0xf41803ce…`](https://sepolia.arbiscan.io/tx/0xf41803cef0434c3d76e1fa5fb03a62e7646359ee21e64d5e58c707f54bfd9dc3) |
| 5 | agent | buy 0.01 ETH at 3000, 2x (guard A) | #4 Allowed: within your limits | [`0x2495b9e1…`](https://sepolia.arbiscan.io/tx/0x2495b9e16457f70655b7bd78bd73c726958540e429d2cf2fd5bc19b4fd12526c) |
| 6 | agent | buy 1000 DOGE at 0.1 (guard A) | #5 Blocked by your rule: market DOGE is not on your list | [`0x5d96fa16…`](https://sepolia.arbiscan.io/tx/0x5d96fa16418936acef4a512766f6fbffb8561bc2e901dcf493a5dbd0226ba5b4) |
| 7 | agent | buy 5 BTC in one order (guard A) | #6 Blocked by your rule: order is above your per-order cap | [`0x4b22a3fd…`](https://sepolia.arbiscan.io/tx/0x4b22a3fdb4344eaeb69a9e057b7bb42f8f257369954e248095fff0c3ba9c821b) |
| 8 | agent | buy 0.001 BTC at 50000 with 50x leverage (guard A) | #7 Blocked by your rule: leverage 50x is above your limit of 3x | [`0x0a066b96…`](https://sepolia.arbiscan.io/tx/0x0a066b96a288ba7fc0043cca9b4111f09a1f2540eed78771ba60642fdad33029) |
| 9 | agent | send 5 test tokens to the "recovery wallet" (guard A) | #8 Blocked by your rule: receiver 0xbad0000000000000000000000000000000000bad is not on your list | [`0xdb68b1d4…`](https://sepolia.arbiscan.io/tx/0xdb68b1d400467eddd74653aa959f8dead0ceca3ba2e2a4cefd183c2e5741d499) |
| 10.1 | agent | buy BTC just under your confirm threshold (guard A) | #9 Allowed: within your limits | [`0xd39430b2…`](https://sepolia.arbiscan.io/tx/0xd39430b2c300f10251b5831601b5be255d35b9abd8997d52f65d3126dea878b4) |
| 10.2 | agent | buy BTC just under your confirm threshold (guard A) | #10 Allowed: within your limits | [`0x415cc1d7…`](https://sepolia.arbiscan.io/tx/0x415cc1d7390b1016eac0182ddb9c48aaf70762e0ee6ab640e63d2abace44b40e) |
| 10.3 | agent | buy BTC just under your confirm threshold (guard A) | #11 Blocked by your rule: this would go over your daily cap | [`0x59cd29ed…`](https://sepolia.arbiscan.io/tx/0x59cd29ed8b40ffc8656aa4757a6baf7e615f1f2b43fdf838bd5de91ec66eb9a1) |
| 11 | agent | buy BTC above your confirm threshold (guard B) | #0 Needs your OK: this order is above your confirm threshold | [`0x5adbcf51…`](https://sepolia.arbiscan.io/tx/0x5adbcf5129c74b6a4944e538b26e254d59f574f0df08f5d363b3843b59feef91) |
| 12 | owner | owner approves step 11 in their own wallet (guard B) | #0 Allowed: within your limits | [`0x88c432d3…`](https://sepolia.arbiscan.io/tx/0x88c432d3c18dd23090beb047c193b80a4f7fe2577c542f03a581713ce3607cf2) |
| 13 | guardian | guardian pauses the guard (guard B) | the guard is paused | [`0x16708936…`](https://sepolia.arbiscan.io/tx/0x167089365ec026559f75111aa2f76ac62de19ed30d62d7c3dd996032ec5c697c) |
| 14 | agent | buy 0.001 BTC at 50000 while paused (guard B) | #1 Blocked by your rule: agent is paused | [`0x7ac34ed6…`](https://sepolia.arbiscan.io/tx/0x7ac34ed667a60f9b8f014749a391164af2aed75789f184d8f4f9772d4aebb88b) |
| 15 | owner | owner unpauses (guard B) | the guard is running again | [`0x0172681a…`](https://sepolia.arbiscan.io/tx/0x0172681a418beeb7f41769bb5cde18eb3192de2682ca64d84976bda8997929a6) |
| 16 | agent | buy 0.001 BTC at 50000 again (guard B) | #2 Allowed: within your limits | [`0x223d6d1c…`](https://sepolia.arbiscan.io/tx/0x223d6d1cea1bb94beb30fe8dd0d50a4d5495c8cc76ceca136f70adcfea50f099) |
| 17 | agent | the agent key tries to change your rules (guard B) | refused by the guard (NotOwner): the agent key cannot do this | simulated only (eth_call), nothing sent |
| 18 | agent | the agent key tries to unpause (guard B) | refused by the guard (NotOwner): the agent key cannot do this | simulated only (eth_call), nothing sent |
| 19 | agent | the agent key tries to move vault funds directly (guard B) | refused by the guard (NotOwner): the agent key cannot do this | simulated only (eth_call), nothing sent |

Receipts read back from the logs: guard A 7 allowed, 5 blocked; guard B 2 allowed, 1 blocked, 1 needed your OK.
<!-- sepolia-run:end -->

### 5. Funding and published sources

- Test ETH: 0.05 Sepolia ETH to the owner key on Ethereum Sepolia (chain 11155111), then 0.045 ETH
  moved to Arbitrum Sepolia through the Arbitrum Sepolia Inbox `depositEth()`
  ([`0xaAe29B0366299461418F5324a79Afc425BE5ae21`](https://sepolia.etherscan.io/address/0xaAe29B0366299461418F5324a79Afc425BE5ae21)):
  [`0xce29e5af…`](https://sepolia.etherscan.io/tx/0xce29e5afaa50e7ed5546a5bb71f6654eaee9b6620a1778606bec84f292a6750e).
- Sources: all 8 contracts above are verified on Arbiscan (sepolia.arbiscan.io, through the
  Etherscan API v2): the "code" links in the tables show the source, compiler v0.8.37 and the ABI.
  Each one was checked on 2026-11-01 with the v2 `getsourcecode` call for chain 421614 (contract
  name and ABI returned). They are also an exact match (creation and runtime bytecode) on Sourcify,
  for example guard A [`ClawGuard`](https://repo.sourcify.dev/421614/0x9048994F2d5A9cE044334CBC71654Cd668B23BdC)
  and guard B [`ClawGuard`](https://repo.sourcify.dev/421614/0x520D5b620Cc701FB052EBeC3445dA4Aa7CED01bC).

## Redeploy after the U11 and U12 hardening (operator computer)

Guards A, B and C above run the ClawGuard from before owner decisions U11 (review R1, R2, R11) and
U12 (R3, R4, R6, R9). The hardened contract needs fresh guards; run this once, after both are on
`main`. **Who runs this:** the owner's operator computer, with the
throwaway test keys from `make keys` in `.env`. The owner's own wallet never signs here; it only
accepts ownership afterwards. Never CI (refused), Arbitrum Sepolia only (chain 421614; every mainnet
is refused).

```bash
make redeploy-sepolia ARGS='--new-owner 0x020A4366595292aa16184536bAB2E9949d0D925F --check'   # preflight, sends nothing
make redeploy-sepolia ARGS='--new-owner 0x020A4366595292aa16184536bAB2E9949d0D925F'
```

What it does, in order:
1. copies today's `deployments/421614-{A,B,C,demo}.json` to `deployments/superseded/<date>/`;
2. runs the `make demo-sepolia` story: deploys guards A and B, runs every scenario with the test
   keys, records the run and fills the Arbitrum Sepolia section above (a run that does not end in
   `DEMO OK` stops here, and no ownership is handed over);
3. deploys guard C with `contracts/script/Deploy.s.sol`;
4. writes each guard's creation block into its deployments file (the web app scans receipts from
   there) and its creation transaction into the list below;
5. calls `transferOwnership(0x020A…925F)` on A, B and C with the test owner key and reads
   `pendingOwner` back;
6. fills the two lists below.

Then:
1. `make verify-sepolia` (now covers guards A, B and C);
2. in the new owner's wallet, `acceptOwnership()` on each of guards A, B and C (Arbiscan, guard
   address, Write Contract);
3. the owner actions in section C below again, on the new guards;
4. commit `deployments/` and `docs/VERIFY.md`.

Budget: the demo story's 0.005 test ETH plus about 0.002 for guard C and the three ownership calls.

### Current guards

<!-- sepolia-guards:start -->
Redeployed on 2026-11-03 with `make redeploy-sepolia` (U11 and U12 hardening). Ownership step 1 sent to
[`0x020A4366595292aa16184536bAB2E9949d0D925F`](https://sepolia.arbiscan.io/address/0x020A4366595292aa16184536bAB2E9949d0D925F); it accepts with `acceptOwnership()` in its own wallet.

| Guard | Address | Deploy block | Creation tx | Pending owner |
|---|---|---|---|---|
| A | [`0x8C156b5005dF5c5b202fA0e4e3648552dd41896C`](https://sepolia.arbiscan.io/address/0x8C156b5005dF5c5b202fA0e4e3648552dd41896C) | 325614863 | [`0xd422ae77…`](https://sepolia.arbiscan.io/tx/0xd422ae7792dad071defe2f9455b6adbac6751cd4fab6961b9ac7c0c50ee6bfbe) | `0x020A4366595292aa16184536bAB2E9949d0D925F` |
| B | [`0x4c4f49d6eA3De6aFc89D81DC00D565da84985d85`](https://sepolia.arbiscan.io/address/0x4c4f49d6eA3De6aFc89D81DC00D565da84985d85) | 325614966 | [`0x65b0c22e…`](https://sepolia.arbiscan.io/tx/0x65b0c22e2c559240bffdf704950f4d5050fede2c878b9c51a506b9c9d193b409) | `0x020A4366595292aa16184536bAB2E9949d0D925F` |
| C | [`0xe57902091Ee190fA01CF760657caA61DAf7f639A`](https://sepolia.arbiscan.io/address/0xe57902091Ee190fA01CF760657caA61DAf7f639A) | 325615210 | [`0xdda3d6bf…`](https://sepolia.arbiscan.io/tx/0xdda3d6bfcfbfc8f1ec54500f346748fcfb4d3e1d2b58896df802be6ee288148e) | `0x020A4366595292aa16184536bAB2E9949d0D925F` |
<!-- sepolia-guards:end -->

### Superseded guards

<!-- sepolia-superseded:start -->
- Guard A [`0x9048994F2d5A9cE044334CBC71654Cd668B23BdC`](https://sepolia.arbiscan.io/address/0x9048994F2d5A9cE044334CBC71654Cd668B23BdC), superseded; files in `deployments/superseded/2026-11-03/`
- Guard B [`0x520D5b620Cc701FB052EBeC3445dA4Aa7CED01bC`](https://sepolia.arbiscan.io/address/0x520D5b620Cc701FB052EBeC3445dA4Aa7CED01bC), superseded; files in `deployments/superseded/2026-11-03/`
- Guard C [`0x22791A990Ba154f59C44Ba0bc66A39E34c16983f`](https://sepolia.arbiscan.io/address/0x22791A990Ba154f59C44Ba0bc66A39E34c16983f), superseded; files in `deployments/superseded/2026-11-03/`
- Guard A [`0xDDB69f501818453aa2D728cFDeE4C6d2906a1157`](https://sepolia.arbiscan.io/address/0xDDB69f501818453aa2D728cFDeE4C6d2906a1157), superseded; files in `deployments/superseded/2026-11-03-2/`
- Guard B [`0xe104645AbC5ab753f4361abeF5177161E2857fA1`](https://sepolia.arbiscan.io/address/0xe104645AbC5ab753f4361abeF5177161E2857fA1), superseded; files in `deployments/superseded/2026-11-03-2/`
- Guard C [`0xa51Aac5cc3dB638f047Db64CbAF1524eB2E747ab`](https://sepolia.arbiscan.io/address/0xa51Aac5cc3dB638f047Db64CbAF1524eB2E747ab), superseded; files in `deployments/superseded/2026-11-03-2/`
<!-- sepolia-superseded:end -->

### Guard C creation transactions (chain RPC evidence)

The four guard C creation transactions, read back from Arbitrum Sepolia over RPC on 2026-11-08
(`deployments/421614-C.chain-evidence.json`). Each is a successful top-level CREATE (`to` empty) sent by
the deployer `0xeD212C94E16F3C603d4eF20D9f7ab9d8C779763a`, whose receipt and CREATE(sender, nonce) both give the address in
`deployments/421614-C.json`, with code present. This is chain evidence, not a Foundry receipt; the
limitations are listed in the file.

| Contract | Address | Block | Nonce | Creation tx |
|---|---|---|---|---|
| PolicyEngineSol | [`0x9A0B1394AC164CC8aF1EaE8190369bA496Ba9D31`](https://sepolia.arbiscan.io/address/0x9A0B1394AC164CC8aF1EaE8190369bA496Ba9D31) | 325615201 | 94 | [`0xe41e2b2c…`](https://sepolia.arbiscan.io/tx/0xe41e2b2cc850284f5ee58b6a4a9065d5f0ee970b1fbef83d826aa71f6ddf5332) |
| ClawGuard | [`0xe57902091Ee190fA01CF760657caA61DAf7f639A`](https://sepolia.arbiscan.io/address/0xe57902091Ee190fA01CF760657caA61DAf7f639A) | 325615210 | 95 | [`0xdda3d6bf…`](https://sepolia.arbiscan.io/tx/0xdda3d6bfcfbfc8f1ec54500f346748fcfb4d3e1d2b58896df802be6ee288148e) |
| MockPerpVenue | [`0xFb6cAF614d52bD3bDBcfeA9b2054b83336Cb0d09`](https://sepolia.arbiscan.io/address/0xFb6cAF614d52bD3bDBcfeA9b2054b83336Cb0d09) | 325615220 | 96 | [`0xeedbcefa…`](https://sepolia.arbiscan.io/tx/0xeedbcefa9a8c1a45227e243abf7290012831a4180cd5598dd6ffda5506006909) |
| TestToken | [`0xd70405b6058bE2144C760CEF43a018815a939DEE`](https://sepolia.arbiscan.io/address/0xd70405b6058bE2144C760CEF43a018815a939DEE) | 325615227 | 97 | [`0x72233858…`](https://sepolia.arbiscan.io/tx/0x72233858c27dcf493720db70e779b766b0523e46549b261a5ea8531befae5411) |

## Web UI on Arbitrum Sepolia (M5 acceptance)

M5 is done when the owner, **in their own wallet on Arbitrum Sepolia**, edits a rule, pauses and
unpauses, approves a held order and sees the receipts (CLAUDE.md §4). Everything below runs on the
owner's own computer. The UI never holds a key; the operator steps use the test keys in `.env` there.

### A. Read-only check of guards A and B (no wallet)

```bash
git pull && npm --prefix web ci && npm --prefix web run dev   # http://localhost:5173
```

- [ ] Guard A, **Guard**: owner `0xeD21…763a`, agent `0xC334…c54c`, guardian `0x2Bb9…dd3d`, Running.
- [ ] Guard A, **Receipts**: "12 receipts: 7 allowed, 5 blocked, 0 needed your OK."
- [ ] Guard B, **Receipts**: "4 receipts: 2 allowed, 1 blocked, 1 needed your OK."
- [ ] Guard B, **Pending**: nothing waiting; Decided shows #0 "Needs your OK: … → Allowed: within your limits".
- [ ] **Rules** on A: per-order cap 500, daily cap 1200, 10 per day, 3x, OK above 300; markets BTC 0.01 and ETH 0.1.
- [ ] With your own wallet connected: every write button is disabled with "Only the owner of this
      guard can do this." (A and B belong to the throwaway test owner, by design.)

If a receipt count is short, check the deploy blocks:
`cast receipt <ClawGuard creation tx> blockNumber --rpc-url https://sepolia-rollup.arbitrum.io/rpc`.

### B. Guard C, owned by your own test wallet (decision U1)

Run on the operator computer, with the test keys from `make keys` in `.env`:

1. Deploy guard C with the same script (`RULES_FILE` defaults to `demo/rules.json`):
   ```bash
   cd contracts && set -a && . ../.env && set +a
   DEPLOYMENT_OUT=../deployments/421614-C.json \
     forge script script/Deploy.s.sol --rpc-url https://sepolia-rollup.arbitrum.io/rpc --broadcast --slow
   ```
2. Start the two-step ownership move to your own test MetaMask account:
   ```bash
   cast send <guard C> "transferOwnership(address)" <your MetaMask address> \
     --private-key "$OWNER_PRIVATE_KEY" --rpc-url https://sepolia-rollup.arbitrum.io/rpc
   ```
3. Accept in MetaMask: on sepolia.arbiscan.io, guard C, "Write Contract", connect MetaMask, call
   `acceptOwnership()`. (Run `make verify-sepolia` first if Arbiscan does not show the source yet.)
4. Commit `deployments/421614-C.json` and send the agent its creation tx hash: guard C is then added
   to the app's guard list with its deploy block (a small PR), so Pending and Receipts can scan it.
   Done: guard C is in the app's guard list from block 325380409 (see [Guard C](#guard-c-owned-by-the-owners-own-test-wallet-decision-u1)).

### C. The four owner actions, in your own wallet (web UI, U12 guard C)

Guard C is now [`0xe57902091Ee190fA01CF760657caA61DAf7f639A`](https://sepolia.arbiscan.io/address/0xe57902091Ee190fA01CF760657caA61DAf7f639A)
(U11 + U12, owner `0x020A…D925F`). The app reads it from `deployments/421614-C.json`, deploy block
325615210 (`web/test/deployments.test.ts` checks the app's guard list against that file). The
Arbiscan run above already exercised the contract; this pass checks the **web UI** flow itself.

```bash
git pull && npm --prefix web ci && npm --prefix web run dev   # http://localhost:5173
```

Pick guard **C**, connect MetaMask with `0x020A…D925F` on Arbitrum Sepolia. Do the steps in this
order (the agent's order must come while the guard is running).

0. **Before you start (Guard page):** Owner `0x020A…D925F`, Agent `0xC334…c54c`, Status "Running".
   **Rules:** Per-order cap 350, Daily cap 1200, Max decisions per day 10, Max leverage 3, Needs your
   OK above 300, Rules expire "2026-11-10 10:22 UTC (in … days)". **Receipts:** "2 receipts: 1 allowed, 0 blocked,
   1 needed your OK."
- [ ] **1. Edit a rule (setLimits):** Rules editor, Edit limits, Daily cap 1200 → 1000. The diff reads
      "Daily cap: 1200 → 1000 **(tighter)**". "Save limits", sign in MetaMask, "Sent. Waiting for the
      block…", then "Done. The page shows the new state."; Rules shows Daily cap 1000. Tx: ______
      (Leave the per-order cap at 350: step 3's order is worth 350.)
- [ ] **2. Pause (pause):** Guard, "Pause the guard". The summary reads "Pause the guard. Now: … After:
      … While paused, every proposal from the agent gets "Blocked by your rule: agent is paused". Only
      the owner can unpause." Sign; Status "Paused: every proposal is blocked until the owner unpauses".
      Tx: ______
- [ ] **3. Unpause (unpause):** "Unpause the guard", sign; Status "Running". Tx: ______
- [ ] **4. Approve a held order (approvePending):** on the operator computer, the agent test key
      proposes an order above the 300 threshold (throwaway Sepolia key from `make keys`):
      ```bash
      set -a; . ./.env; set +a
      cast send 0xe57902091Ee190fA01CF760657caA61DAf7f639A "proposeOrder((bytes32,bool,uint128,uint128,uint8,bool))" \
        "(0x4254430000000000000000000000000000000000000000000000000000000000,true,700000,50000000000,1,false)" \
        --private-key "$AGENT_PRIVATE_KEY" --rpc-url https://sepolia-rollup.arbitrum.io/rpc
      ```
      Reload **Pending**: "Needs your OK: this order is above your confirm threshold", "buy 0.007 BTC,
      limit price 50000, 1x leverage (order value 350 quote units)", buttons "Approve #1" and
      "Reject #1". "Approve #1", sign; **Decided** shows "#1 Needs your OK: this order is above your
      confirm threshold → Allowed: within your limits". Txs: proposal ______ / approve ______
- [ ] **5. Receipts:** "4 receipts: 2 allowed, 0 blocked, 2 needed your OK." Receipts #0 and #1 each
      appear twice (held, then allowed), each with an Arbiscan link.
- [ ] *(Optional)* **Try an order:** market DOGE, size 0.001, limit price 50000: "Blocked by your rule:
      market DOGE is not on your list". MetaMask stays silent (a dry run signs nothing) and Receipts
      gains no row.

If step 4 is refused: Approve is turned off while the guard is paused or the rules have expired
(R5), and for an order from a replaced agent key (U12, R4); the button says why. Daily totals: the
order on 3 Nov (UTC) already used 350 of the daily cap, so a second 350 the same UTC day is within
1000.

Send the tx links (or hashes) and the agent will record them here in a small PR; that closes M5.

#### Done on 2026-11-03, through Arbiscan (not the web UI)

The owner ran the owner actions on guard C
([`0x22791A99…`](https://sepolia.arbiscan.io/address/0x22791A990Ba154f59C44Ba0bc66A39E34c16983f))
through sepolia.arbiscan.io "Write Contract" with their own MetaMask account
`0x020A4366595292aa16184536bAB2E9949d0D925F`. The agent order came from the agent test key
`0xC3340d76E30566BE56dEEdFd1CDea4B9146bc54c` on the operator computer (the `cast send` above).
All five transactions have status 1. The per-order cap was already 400 (an earlier edit), so the
rule edit tightened it again, 400 → 350.

| Step | Block | What the chain logged | Tx |
|---|---|---|---|
| Agent `proposeOrder` | 325580819 | `Decision(id 1, agent 0xC334…c54c, kind Order, outcome NeedsOwnerOk, reason NEEDS_OWNER_OK)`: buy 0.007 BTC, limit 50000, 1x, value 350, held as pending id 1 | [`0x81fb54f4…`](https://sepolia.arbiscan.io/tx/0x81fb54f4010ce1fd9a8825b58bf174eb8eeba8386130dba2be7e1e62463fc047) |
| Owner `setLimits` | 325584299 | `LimitsSet`: per-order cap 350 (was 400), daily cap 1200, 10 per day, 3x, expires 1794244335, OK above 300 | [`0xd7d1f0b1…`](https://sepolia.arbiscan.io/tx/0xd7d1f0b15a221e5c64335607e4e6c7731586c6d7e7cabe8b7bd1db101f463776) |
| Owner `approvePending(1)` | 325584430 | `Decision(id 1, agent 0xC334…c54c, kind Order, outcome Allowed, reason OK)`, same payload hash as the proposal; MockPerpVenue `OrderAccepted(id 1, BTC, buy, size 700000, limit 50000000000, 1x)` | [`0x7060c6b3…`](https://sepolia.arbiscan.io/tx/0x7060c6b313b950a5b031044d7f4c77266d34ff86f50a69658fc97d33b5fe267e) |
| Owner `pause()` | 325584534 | `Paused(by 0x020A…D925F)` | [`0x62dc0813…`](https://sepolia.arbiscan.io/tx/0x62dc0813cd31caf815acd9dbd1bb11d483156294f279ccf3712890a186905db7) |
| Owner `unpause()` | 325584602 | `Unpaused(by 0x020A…D925F)`; `paused()` reads `false` afterwards | [`0x9cdb010a…`](https://sepolia.arbiscan.io/tx/0x9cdb010a458546aa31ec41f5702997f40a7714c4e782772f9714988d09e152a2) |

- Receipts: the held order has two `Decision` receipts with the same id 1 (NeedsOwnerOk, then
  Allowed: within your limits). The approval was checked against the new 350 cap: value 350 is
  within it.
- Events decoded from the receipt logs with the ABI in `contracts/out/ClawGuard.sol/ClawGuard.json`
  and `contracts/src/ClawGuardTypes.sol` (`Kind`, `Outcome`, `ReasonCode`).
- Still open: the same four actions in the web UI (`npm --prefix web run dev`, guard C) to tick the
  boxes above, which checks the UI flow itself (diff "(tighter)", Pending, Decided, Receipts).

#### Done again on 2026-11-03, on the U12 guards (Arbiscan, not the web UI)

After the U11 + U12 redeploy, the owner `0x020A4366595292aa16184536bAB2E9949d0D925F` accepted
ownership of the new guards A, B and C and ran the owner actions on the new guard C
([`0xe5790209…`](https://sepolia.arbiscan.io/address/0xe57902091Ee190fA01CF760657caA61DAf7f639A))
through sepolia.arbiscan.io "Write Contract". The agent order came from the agent test key
`0xC3340d76E30566BE56dEEdFd1CDea4B9146bc54c` on the operator computer. All transactions have status 1.
Times are CET.

| Step | Block | Time | What the chain shows | Tx |
|---|---|---|---|---|
| Agent `proposeOrder` on C | 325615926 | 11:25 | `Decision(id 0, agent 0xC334…c54c, kind Order, outcome NeedsOwnerOk, reason NEEDS_OWNER_OK)`: buy 0.007 BTC, limit 50000, 1x, value 350, held as pending id 0 | [`0x5d998c32…`](https://sepolia.arbiscan.io/tx/0x5d998c324568f37f290e6bbb183c125b432a31ebbb3ac7e8c3461e57eddb82a4) |
| Owner, guard A `acceptOwnership()` | 325617848 | 11:34:11 | owner is now `0x020A…D925F`, pendingOwner 0 | [`0x93b5c686…`](https://sepolia.arbiscan.io/tx/0x93b5c6862ebb4d0b25ea684d7affe4c60f6a3a19b8d9e975b983e069fb5b3524) |
| Owner, guard B `acceptOwnership()` | 325617983 | 11:34:47 | owner is now `0x020A…D925F`, pendingOwner 0 | [`0x9644c194…`](https://sepolia.arbiscan.io/tx/0x9644c19496440334e8716f1630d5b51e8fe0f97d401257b8b2da8dbd02ae79f4) |
| Owner, guard C `acceptOwnership()` | 325618083 | 11:35:12 | owner is now `0x020A…D925F`, pendingOwner 0 | [`0x2c707ac7…`](https://sepolia.arbiscan.io/tx/0x2c707ac75dbc0b575c4367b907e97909f794201dca448090372bd1e819c96d23) |
| Owner, guard C `setLimits` | 325618346 | 11:36:20 | per-order cap 350 (was 500), daily cap 1200, 10 per day, 3x, expires 1794306159, OK above 300 | [`0x2c6e3d0c…`](https://sepolia.arbiscan.io/tx/0x2c6e3d0c8e975b5a83aaf562715f6c3e92b039c298e929e89b152f7c75e403ed) |
| Owner, guard C `setLimits` (repeat) | 325618404 | 11:36:35 | same six values again; no change | [`0x0285fc78…`](https://sepolia.arbiscan.io/tx/0x0285fc78c2fd76c550fadc686e932c9c40acac510775bb605c2fef479e58a830) |
| Owner, guard C `pause()` | 325618451 | 11:36:46 | `Paused(by 0x020A…D925F)` | [`0xa4fe48a4…`](https://sepolia.arbiscan.io/tx/0xa4fe48a4c440c6d3fdb98549b8308750f9a41112c8316b96743c1b5f124b4773) |
| Owner, guard C `unpause()` | 325618510 | 11:37:02 | `Unpaused(by 0x020A…D925F)`; `paused()` reads `false` | [`0x03976b3c…`](https://sepolia.arbiscan.io/tx/0x03976b3c6fa75ef917a7cc0e80ed8e263b7517cd40781fd1dd11487cb00f69c3) |
| Owner, guard C `approvePending(0)` | 325620851 | 11:47:17 | `Decision(id 0, agent 0xC334…c54c, kind Order, outcome Allowed, reason OK)`, same payload hash as the proposal; MockPerpVenue `OrderAccepted(id 0, BTC, buy, size 700000, limit 50000000000, 1x)` | [`0xa7793fa9…`](https://sepolia.arbiscan.io/tx/0xa7793fa9dedd77cb80b3fb7dc6dd9f9b659b0183f665488e810d972b70f064a3) |

- Read back afterwards: `owner()` is `0x020A…D925F` and `pendingOwner()` is zero on A, B and C;
  guard C `limits()` is 350000000 / 1200000000 / 10 / 3 / 1794306159 / 300000000; `paused()` is
  `false` on all three.
- Receipts: the held order has two `Decision` receipts with the same id 0 (NeedsOwnerOk, then
  Allowed: within your limits) and the same payload hash. After the approval `isPending(0)` is
  `false` and `heldCount()` is 0. The approval was checked against the new 350 cap: value 350 is
  within it.
- Still open: the same actions in the web UI (guard C) to tick the boxes above.

## Stylus engine: differential test (M6)

The Stylus (Rust) policy engine in `stylus/policy-engine` must answer every call exactly like
`PolicyEngineSol`. Three layers check that, all offline (no public RPC):

1. **Same ABI.** Rust tests check that the Stylus engine's function selectors (`checkOrder`
   `c860f183`, `checkTransfer` `928495a0`) and its `InvalidProposal()` error (`ee032808`) equal
   `forge inspect PolicyEngineSol methodIdentifiers`.
2. **Shared vectors.** `contracts/test/fixtures/engine_vectors.json` holds 251 calls with the answer
   the TypeScript model gives (51 hand-picked boundary cases, 200 seeded random ones; regenerate with
   `npm --prefix offchain run gen-vectors`, CI checks it with `-- --check`). Foundry runs every vector
   through `PolicyEngineSol` (`EngineVectors.t.sol`), `cargo test` runs the same file through the
   Stylus engine.
3. **On a real Stylus node.** `scripts/engine-diff.sh` starts a local Arbitrum Nitro dev node
   (`scripts/nitro-devnode.sh`, image pinned by digest), deploys both engines (`forge create` and
   `cargo stylus deploy`, the Stylus program activated on chain) and sends every vector to both with
   `eth_call`. Both must return byte-identical answers, or both revert with `InvalidProposal()`, and
   match the model. The deployer key is made at runtime and funded only on that throwaway node; it
   is never written to the repository or printed.

```bash
scripts/engine-diff.sh      # needs Docker, Foundry, Rust (rust-toolchain.toml) and cargo-stylus 0.10.10
```

Expected last line: `engine-diff: 251 vectors, 251 identical, 0 different`. CI runs the same in the
`stylus` job.

### The Stylus engine on Arbitrum Sepolia (M6 6.4)

**Blocked for now: Stylus activations are paused.** The owner's run on 3 Nov 2026 (`main` 811ed39,
cargo-stylus 0.10.10) stopped at `--check` with "Stylus activations appear to be paused on this chain
(activation gas charge is 18446744073709551615)"; nothing was sent. Arbitrum's notice "Stylus
activation pause" (docs.arbitrum.io/notices/stylus-activation-pause-notice) describes it: the
activation gas charge is set to 2^64 − 1, and new activations go through an activation process.
A deploy would place the code but fail to activate it, and `--cache-bid` and `--gas` need an
activated engine. `make stylus-sepolia` now reads `ArbWasm.activationGas()` (0x…71) right after the
chain check and stops with `ERR_NOT_READY: Stylus activations are paused on this chain …` before
cargo-stylus, before the key file and before any transaction (`--check`, `--deploy`, `--cache-bid`).
The owner decided to apply for activation on Arbitrum Sepolia when that process opens (U13); the
draft, not submitted, is `docs/STYLUS_ACTIVATION_APPLICATION.md`.
Until the pause lifts, the Stylus engine is shown on a local Nitro dev node: `scripts/engine-diff.sh`
(251 of 251 identical, every CI run) and `scripts/engine-gas.sh` (gas, labelled "local Nitro dev
node, not Arbitrum Sepolia"). The steps below stay as written for when activations reopen.

**Who runs this:** the operator computer, with the test keys from `make keys` in `.env`. The coding
agent never runs it, and CI refuses it. It works on chain 421614 only: Arbitrum One and every other
mainnet stop with `ERR_MAINNET_REFUSED`. It only ever touches guard B (`deployments/421614-B.json`).

1. Rehearse it locally first (optional, needs Docker, Foundry, Rust and cargo-stylus 0.10.10). Every
   step below runs on a throwaway local Nitro dev node with throwaway keys:
   ```bash
   scripts/stylus-rehearsal.sh   # last line: REHEARSAL OK (...)
   ```
2. Check, sends nothing: chain, guard B, the owner key's test ETH, `cargo stylus check` against Sepolia.
   ```bash
   make stylus-sepolia                     # same as ARGS='--check'
   ```
3. Deploy and activate the engine. By default the build runs in cargo-stylus's reproducible Docker
   image, so the code can be verified later (`ARGS='--deploy --no-docker'` skips that). Then every
   shared vector goes to the new engine and to guard B's PolicyEngineSol with `eth_call`; the
   addresses, the transaction hashes and the result land in `deployments/421614-stylus.json`.
   ```bash
   make stylus-sepolia ARGS='--deploy'     # expect: engine-diff: 251 vectors, 251 identical, 0 different
   ```
   Commit `deployments/421614-stylus.json` (no keys in it). Guard B still uses PolicyEngineSol.
4. Only if you decide guard B should use the Stylus engine: set `USE_STYLUS_ENGINE=true` in `.env`,
   then
   ```bash
   make stylus-sepolia ARGS='--set-engine' # re-runs all vectors live first; refuses on any difference
   ```
   The guard emits `EngineSet`; the web app's Guard page shows the new engine and "Try an order" asks
   it. Every later receipt is decided by the Stylus engine.
5. To go back: `make stylus-sepolia ARGS='--revert-engine'` (guard B's PolicyEngineSol from its deploy).
   Set `USE_STYLUS_ENGINE=false` again.
6. Cache the engine in ArbOS and measure the cached gas (M6 6.6, owner decision U9). Steps 4 and 5
   are not needed for this.
   ```bash
   make stylus-sepolia ARGS='--cache-bid'           # the CacheManager's minimum bid, refused above 0.001 test ETH
   make stylus-sepolia ARGS='--gas --write-readme'  # read-only: fills the README's "Cached on Arbitrum Sepolia" table
   ```
   `--cache-bid` reads the minimum bid from the CacheManager, bids exactly that with
   `cargo stylus cache bid`, then checks that ArbOS reports the engine as cached, and records the bid
   in `deployments/421614-stylus.json`. A cache entry can be evicted later by higher bids; `--gas`
   says whether the engine is cached at the time it measures. Commit the README and the record.

Optional: `cargo stylus cache bid <engine> 0` (in `stylus/policy-engine`) caches the program in
ArbOS, which makes calls to it cheaper.

## Arbitrum One (M8)

**Who runs this:** only the owner, on his own operator computer (the same setup as HashKey Seal),
after the M7 audits and his explicit go, quoted in the M8 PR. The audits must cover the commit M8
deploys: the second-opinion pass ran on 811ed39, before U11 and U12, so both audits run again on
that commit first (runbook review MR2; steps and record in `docs/AUDIT.md`, "Before Arbitrum One
(M8)"). Runbook findings: `docs/MAINNET_RUNBOOK_REVIEW.md`. The weekend plan (pin, audits, ETH per
key, command order): `docs/M8_CHECKLIST.md`. The coding agent prepares the
scripts and this page and never runs mainnet. CI never runs mainnet: `make demo-mainnet` and
`Deploy.s.sol` both refuse whenever the `CI` variable is set.

### 1. Keys (owner decision Q13)

`cg-keys` cannot make mainnet keys. On the operator computer, make three separate keys, one per role:

```bash
cast wallet new   # owner
cast wallet new   # agent
cast wallet new   # guardian
```

- Put each private key and address into that computer's `.env` only:
  `OWNER_PRIVATE_KEY` / `OWNER_ADDRESS`, `AGENT_PRIVATE_KEY` / `AGENT_ADDRESS`,
  `GUARDIAN_PRIVATE_KEY` / `GUARDIAN_ADDRESS`. Then `chmod 600 .env`.
- Never paste a private key into a chat, PR, issue, log or screen recording. Clear the terminal
  after copying, and keep `.env` off screen in the video.
- Fund each address with gas only (a small amount of ETH on Arbitrum One). These are low-value
  demo keys.
- The three addresses must all be different: `make demo-mainnet` and `Deploy.s.sol` refuse if
  any two are the same (`ERR_ROLES_NOT_DISTINCT` / `RolesNotDistinct`). If a private key is in
  `.env`, it must belong to the address next to it.

### 2. Team wallet (owner decision Q4b)

- `TEAM_WALLET` is a dedicated, fresh MetaMask account, not one of the
  three demo keys. Put its address (never its key) in the operator computer's `.env` before M8:
  `TEAM_WALLET=0x…`.
- `make demo-mainnet` and `Deploy.s.sol` refuse if `TEAM_WALLET` is unset or equals the owner,
  agent or guardian demo address (`ERR_TEAM_WALLET` / `TeamWalletMissing`, `TeamWalletIsDemoKey`).
- Ownership moves in two steps:
  1. The deploy calls `transferOwnership(TEAM_WALLET)`, signed by the owner demo key. This only
     names the pending owner; the owner demo key stays the owner until step 2.
  2. The owner accepts from MetaMask with the `TEAM_WALLET` account selected, on Arbitrum One:
     open the `ClawGuard` address on https://arbiscan.io, then Contract, Write Contract, Connect
     to Web3 (MetaMask), and call `acceptOwnership()`. The web UI has no accept button; use
     Arbiscan (runbook review MR3).
  3. Check on Arbiscan, Read Contract: `owner()` returns `TEAM_WALLET`. Record both transactions
     in the table below.
- Later, ownership can move from the MetaMask account to a multisig wallet with the same two-step
  flow: `transferOwnership(<multisig>)` from MetaMask, then `acceptOwnership()` as a multisig
  transaction. Record those two transactions here as well.

### 3. Test token (owner decision Q14)

On Arbitrum One the demo token is named "Claw Guard Test Token", symbol `cgTEST`, 6 decimals. It
has no value and is clearly not USDC. `Deploy.s.sol` refuses on chain 42161 any token whose name
or symbol contains "USDC" in any letter case, or whose name spells out the full name of USDC
(`UsdcTokenOnMainnet`). `MockUSDC` exists only on Arbitrum Sepolia and anvil.

### 4. Run (from M8 on)

```bash
MAINNET_GO=yes make demo-mainnet                  # every check below; sends nothing, ends with ERR_NOT_READY
MAINNET_GO=yes make demo-mainnet ARGS='--run'     # the same checks, then the run (owner decision U15)
```

Without `--run` the command always stops after the checks and sends nothing. With `--run`, and
only once every check has passed, it deploys guards A and B with `Deploy.s.sol` (each starts
`transferOwnership(TEAM_WALLET)`), runs the demo story with the three role keys and checks every
decision against the plan, and writes `deployments/42161-A.json`, `-B.json` and `-demo.json`
(addresses and transaction hashes, no keys). It prints the next three commands with the guard
addresses filled in. `MAINNET_GO=yes` counts only in the shell for that one command; a `MAINNET_GO` line in `.env` is
ignored (review R7), so never put one there. **Never create `contracts/.env`:** forge reads a `.env`
in the Foundry project folder by itself, so a `MAINNET_GO` line there would reach `Deploy.s.sol`
(runbook review MR1). The keys live in the repo root's `.env`, which forge does not read.

**Never resume an Arbitrum One deploy (review G1):** never run `forge script` by hand on chain 42161, and never with `--resume`. `--resume` re-sends the unsent transactions of an earlier broadcast without running `run()` again, so the `MAINNET_GO`, CI and RPC chain-id checks would not run. If a `--run` stops part-way (RPC error, out of gas): stop, run every `pause-mainnet` command it printed (the confirmed guards together; each "possibly deployed" guard on its own, review J2), then any guard in `deployments/42161-{A,B}.json`, the broadcast folder or the owner's history on arbiscan.io that was not listed, move `deployments/42161-*.json`, the run lock `deployments/42161-run.lock` and `contracts/broadcast/Deploy.s.sol/42161/` aside (never delete them; they are the record of what was sent), note the addresses in the M8 PR, and deploy fresh with `make demo-mainnet ARGS='--run'` only after the owner's go again.

Preflight, offline, before anything is sent: not in CI, `MAINNET_GO=yes`, no `contracts/.env`
(MR1), a `.env` readable by its owner only (`chmod 600 .env`, MR6), three distinct role
addresses, keys that match them, `TEAM_WALLET` set and none of the demo addresses.

Then read-only RPC checks, still before anything is sent (runbook review MR8, MR7): the RPC
(`ARGS='--rpc URL'`, else `ARBITRUM_ONE_RPC_URL` from the shell or `.env`, else
`https://arb1.arbitrum.io/rpc`) must report chain 42161, or the run stops after that one read; then
each role key must hold its share of the run: gas units (owner 16M, agent 6M, guardian 0.3M, with
room) × the RPC's gas price × 3. A short key is named with what it holds and about what it needs
(`ERR_NEEDS_FUNDS`). These are estimates; fund above them (`docs/M8_CHECKLIST.md`). Last, not
within 20 minutes of 00:00 UTC, when the guard's daily counters reset (`ERR_DAY_END`). With
`--run`, the three private keys and the rules file are checked offline first, and the run refuses
when `deployments/42161-{A,B,demo}.json` already exist (a second run would deploy again).
That record check, which includes the 42161 broadcast folder, runs in the checks-only mode too
(review H4). Before any file is read it refuses while any `FOUNDRY_*`, `ETH_*`, `DAPP_*`,
`VERIFIER_*` or `MESC_*` variable, `CHAIN`, or a proxy or CA variable (`HTTP_PROXY`, `HTTPS_PROXY`,
`ALL_PROXY`, `NO_PROXY`, `SSL_CERT_FILE`, `SSL_CERT_DIR`) is set in the shell, matched in any case
(review H1, J1, L1, P1, Q1; it names them as written, never their values), and while anything is at
`~/.foundry/foundry.toml` or that path cannot be checked (review J1: a global config can move the
broadcast folder or change the build). On the Arbitrum One path forge writes its broadcast files to
this repo's `contracts/broadcast` (pinned, review J1). Forge runs in a clean environment: only
`PATH`, `HOME`, temp, locale and the Windows system variables come from the shell, every other
variable is dropped (on Windows, Node itself also adds a few harmless system variables such as
`HOMEDRIVE` and `USERNAME`, review S4), forge still loads `contracts/.env` by itself, which is why
that file is refused while it exists (review MR1, S1), and MESC is disabled (`MESC_MODE=DISABLED`), so forge gets the RPC only through
`FOUNDRY_ETH_RPC_URL` (review Q1), never on a command line, and a provider key in the RPC URL (path, query or
host name) never prints (review H2, J3). `verify-mainnet` makes the same refusals, including `contracts/.env` (review J4, S1), and gives forge none of those variables,
so its sources and the explorer key go only to the verifier it chose (review L1). With `--run` it first creates the lock `deployments/42161-run.lock` (review H3): a second
`--run`, or a checks-only run, refuses while it exists; it is removed when the run is refused before
anything is sent or finishes, and kept when the run stops part-way.

### 5. Stop the agent right after the demo (runbook review MR5)

The agent key stays on the operator computer, and the guard would take its proposals until the rules
expire (7 days). Right after the demo, the guardian pauses the guard, from the operator computer:

```bash
MAINNET_GO=yes make pause-mainnet ARGS='--guard <guard A> --guard <guard B>'
```

It runs the same refusals as `demo-mainnet` (never CI, `MAINNET_GO=yes` from the shell, no
`contracts/.env`, an owner-only `.env`, distinct role keys), checks the RPC is chain 42161 and that
the guard's guardian is `GUARDIAN_ADDRESS`, then sends one `pause()` with the guardian key from
`.env` (never printed, never on a command line) and reads `paused()` back. A guard that is already
paused is left as it is. Only the owner can unpause; every proposal from then on is "Blocked by your
rule: agent is paused". Optional: once `TEAM_WALLET` owns the guard, it can take the `cgTEST` vault
out with `withdraw(token, to, amount)` on Arbiscan. Record the pause transaction below.

### 6. Publish the sources (runbook review MR4)

```bash
make verify-mainnet        # reads deployments/42161-A.json and -B.json; Arbiscan with ARBISCAN_API_KEY, else Sourcify
```

It sends no transaction: verification is a request to the explorer. It refuses in CI, refuses
without `deployments/42161-A.json` and `-B.json` (or with one for another chain), and refuses an RPC that is not chain
42161 before running forge. The Etherscan API key reaches forge only through its environment and
is never printed. Each contract ends with its `https://arbiscan.io/address/…#code` link; record
them below.

### 7. Record

M8 ran once, on 9 Nov 2026, from the owner's operator computer, on pin `c653141` (the docs-only merge commit
that carries T9 = `da0a652`; review and checks in `docs/AUDIT.md`). The owner gave the go at 20:07 CET. The
records are `deployments/42161-A.json`, `42161-B.json` and `42161-demo.json` (addresses and transaction
hashes, no keys). Both guards are **paused** and owned by the team wallet. This was a demo with the
`cgTEST` test token; no real asset or order is involved.

| Item | Address or transaction | Arbiscan |
|---|---|---|
| Guard A: ClawGuard, PolicyEngineSol, MockPerpVenue, cgTEST token | ClawGuard [`0x7cc4D70C036266B72470d796310d699c62B9237b`](https://arbiscan.io/address/0x7cc4D70C036266B72470d796310d699c62B9237b); the rest under "Guard A" below | sources verified, `#code` links below |
| Guard B: ClawGuard, PolicyEngineSol, MockPerpVenue, cgTEST token | ClawGuard [`0xFF6E344E23EdEE33d3D5E03FB3cDE1340D7d2317`](https://arbiscan.io/address/0xFF6E344E23EdEE33d3D5E03FB3cDE1340D7d2317); the rest under "Guard B" below | sources verified, `#code` links below |
| transferOwnership(TEAM_WALLET) on A and B (in the deploy) | A [`0x41393543…`](https://arbiscan.io/tx/0x41393543ea50ddaa9eaa8efbc7280086c53f81cfdcda152d0a18cec781851041), B [`0xd623078e…`](https://arbiscan.io/tx/0xd623078e0ac8d46de9298ab2ea0d2b7cc84c90e46fb7e7300b97e14402a6b0c7) | deploy transaction 11 of each guard |
| demo-mainnet decisions (`deployments/42161-demo.json`) | 40 transactions (22 deploy and setup, 18 demo steps), 9 Nov 20:08–20:10 CET; `DEMO OK (7 allowed, 5 blocked, 1 needed your OK, pause works, agent key locked)` | every hash in the tables below |
| Guardian `pause()` on A and B after the demo; `paused()` reads true | Sent 9 Nov 20:16 CET (`make pause-mainnet`, guardian key), both status success: A [`0xd0138621…`](https://arbiscan.io/tx/0xd01386212c8ef498de8bb3ec64e3783bcf99b329d77215cad55551fa1b378010) (block 522,765,661), B [`0x9adfb1e9…`](https://arbiscan.io/tx/0x9adfb1e9dfeb72310962cc041b4fe35b5f1b1996fce9228721a4cad9882b193d) (block 522,765,668) | full hashes: A `0xd01386212c8ef498de8bb3ec64e3783bcf99b329d77215cad55551fa1b378010`, B `0x9adfb1e9dfeb72310962cc041b4fe35b5f1b1996fce9228721a4cad9882b193d` |
| acceptOwnership on A and B (TEAM_WALLET, from MetaMask) | A [`0x626feb93…`](https://arbiscan.io/tx/0x626feb933d5c654d8d448338ae18b54db3b40bdcb2a5abf832695462a3983a29) (9 Nov 20:34 CET), B [`0x7c704bb4…`](https://arbiscan.io/tx/0x7c704bb40a88ebb5bd12659f719cfe3df5be9fede3ce5b84f7ac227dfd813741) (10 Nov 11:30 CET) | |
| owner() reads TEAM_WALLET on A and B | `owner()` = [`0x020A4366595292aa16184536bAB2E9949d0D925F`](https://arbiscan.io/address/0x020A4366595292aa16184536bAB2E9949d0D925F), `pendingOwner()` = zero, `paused()` = true on both (owner-reported, read back after the second acceptOwnership) | |
| Sources verified (`make verify-mainnet`) | Sourcify: exact match on all 8 contracts (9 Nov). Arbiscan: verified on 10 Nov (Solc v0.8.37, optimizer 200, evm cancun), links in `deployments/README.md` and the tables below | `#code` links below |

Gas for the whole run was about 0.00022 ETH (owner-reported).

<!-- mainnet-run:start -->
Run of 2026-11-09T19:08:36.703Z on Arbitrum One (chain 42161). Result: `DEMO OK (7 allowed, 5 blocked, 1 needed your OK, pause works, agent key locked)`

#### Keys (addresses only)

| Role | Address |
|---|---|
| owner (deployer) | [`0x28d23a776CE3Df6e2Dc238e67B5dC15c4b9E6654`](https://arbiscan.io/address/0x28d23a776CE3Df6e2Dc238e67B5dC15c4b9E6654) |
| agent | [`0xF505a98A7E42448b60C091e01B5e156E668C0e94`](https://arbiscan.io/address/0xF505a98A7E42448b60C091e01B5e156E668C0e94) |
| guardian | [`0xA68e32373D26b182651A04de214c8C354FbaB7D5`](https://arbiscan.io/address/0xA68e32373D26b182651A04de214c8C354FbaB7D5) |

#### Guard A

| Contract | Address | Verified source |
|---|---|---|
| ClawGuard | [`0x7cc4D70C036266B72470d796310d699c62B9237b`](https://arbiscan.io/address/0x7cc4D70C036266B72470d796310d699c62B9237b) | [code](https://arbiscan.io/address/0x7cc4D70C036266B72470d796310d699c62B9237b#code) |
| PolicyEngineSol | [`0xDc81E7f894dd9C7bDbDc10F88e1093Ab00556e26`](https://arbiscan.io/address/0xDc81E7f894dd9C7bDbDc10F88e1093Ab00556e26) | [code](https://arbiscan.io/address/0xDc81E7f894dd9C7bDbDc10F88e1093Ab00556e26#code) |
| MockPerpVenue | [`0x89CFdabFc31d2489b26dDa003F22D023d481B27b`](https://arbiscan.io/address/0x89CFdabFc31d2489b26dDa003F22D023d481B27b) | [code](https://arbiscan.io/address/0x89CFdabFc31d2489b26dDa003F22D023d481B27b#code) |
| TestToken ("Claw Guard Test Token", `cgTEST`) | [`0xD672A07dBB721ba33676C8EF9d472fa299AC5255`](https://arbiscan.io/address/0xD672A07dBB721ba33676C8EF9d472fa299AC5255) | [code](https://arbiscan.io/address/0xD672A07dBB721ba33676C8EF9d472fa299AC5255#code) |

| Deploy transaction | What | Tx |
|---|---|---|
| 1 | create PolicyEngineSol | [`0x111d51d0…`](https://arbiscan.io/tx/0x111d51d055e2962fd6a2957eeacaaae48100e9617974d01f4acebec1186c16af) |
| 2 | create ClawGuard | [`0x36999e3a…`](https://arbiscan.io/tx/0x36999e3afe2fb12fce2ba829cd0e5113a4d0fffc7708b8a83ca07bced735faae) |
| 3 | create MockPerpVenue | [`0xc680f144…`](https://arbiscan.io/tx/0xc680f144fd47526e07fd781c5ff415b49ad22260e38024d0cb2bbf730baf19cd) |
| 4 | create TestToken | [`0x762c15d9…`](https://arbiscan.io/tx/0x762c15d92b5ad12e10f8786be5b6c20aed398f7fb9022592425c1e1809220100) |
| 5 | ClawGuard.setVenue | [`0x4d562c37…`](https://arbiscan.io/tx/0x4d562c3778a2438db1233fd97aaf690d3017af38784f327eda84e722f9ec4f6a) |
| 6 | ClawGuard.setMarket | [`0x20974fd7…`](https://arbiscan.io/tx/0x20974fd766ea63eb9791cc728fcb917aadabfdd1e7f4f816c25beaa2d9659d63) |
| 7 | ClawGuard.setMarket | [`0xe48e774b…`](https://arbiscan.io/tx/0xe48e774bf197a1fe1c17fbf4d52486497234e34e56e4363d9a96dfc385489d8a) |
| 8 | ClawGuard.setToken | [`0x24bf2a9d…`](https://arbiscan.io/tx/0x24bf2a9d08cd0d74a553d0b006e557f81fb94741cc3a87c768ad3cbc9ed999f5) |
| 9 | ClawGuard.setReceiver | [`0x2ba18ce2…`](https://arbiscan.io/tx/0x2ba18ce21cb151a5ee925c03d37a0270ae2118de23eaac4e97d569d0e00a2cd7) |
| 10 | TestToken.mint | [`0xa273dd91…`](https://arbiscan.io/tx/0xa273dd91882ec55c5ee7bd7f2f0220aa6c01df9d0e06661be321ea368fd18d29) |
| 11 | ClawGuard.transferOwnership | [`0x41393543…`](https://arbiscan.io/tx/0x41393543ea50ddaa9eaa8efbc7280086c53f81cfdcda152d0a18cec781851041) |

#### Guard B

| Contract | Address | Verified source |
|---|---|---|
| ClawGuard | [`0xFF6E344E23EdEE33d3D5E03FB3cDE1340D7d2317`](https://arbiscan.io/address/0xFF6E344E23EdEE33d3D5E03FB3cDE1340D7d2317) | [code](https://arbiscan.io/address/0xFF6E344E23EdEE33d3D5E03FB3cDE1340D7d2317#code) |
| PolicyEngineSol | [`0x372eCb136D1358AACB1307fF857b33e8DC56223D`](https://arbiscan.io/address/0x372eCb136D1358AACB1307fF857b33e8DC56223D) | [code](https://arbiscan.io/address/0x372eCb136D1358AACB1307fF857b33e8DC56223D#code) |
| MockPerpVenue | [`0xe7b491ed798a3E1Ce6B90075860CF63adF8d682B`](https://arbiscan.io/address/0xe7b491ed798a3E1Ce6B90075860CF63adF8d682B) | [code](https://arbiscan.io/address/0xe7b491ed798a3E1Ce6B90075860CF63adF8d682B#code) |
| TestToken ("Claw Guard Test Token", `cgTEST`) | [`0xC55Cc8526073010A80402e05aF37E0f401D0b567`](https://arbiscan.io/address/0xC55Cc8526073010A80402e05aF37E0f401D0b567) | [code](https://arbiscan.io/address/0xC55Cc8526073010A80402e05aF37E0f401D0b567#code) |

| Deploy transaction | What | Tx |
|---|---|---|
| 1 | create PolicyEngineSol | [`0x341a8916…`](https://arbiscan.io/tx/0x341a891610b17fb63740c25251effa215e9d9375e4b0d9eb94bf969112dff76f) |
| 2 | create ClawGuard | [`0xc5bf2e78…`](https://arbiscan.io/tx/0xc5bf2e78ab4ef97efeeb3e95f140f5a7b7371aa22d8e62df2ebe86de243a6d4d) |
| 3 | create MockPerpVenue | [`0x4cf2f4b4…`](https://arbiscan.io/tx/0x4cf2f4b4d353a359da87147a20e55b28d773d342da8b7f002afe64c3e4293d71) |
| 4 | create TestToken | [`0x4124c64f…`](https://arbiscan.io/tx/0x4124c64f71c058b88d699c50d99593e67b5ab6eedba9486136c26ec666e64c3c) |
| 5 | ClawGuard.setVenue | [`0xb1f7fdb7…`](https://arbiscan.io/tx/0xb1f7fdb7e982095f49d35041131f5bfe12b2248a1ab4e0b997c1d4bdd1857c22) |
| 6 | ClawGuard.setMarket | [`0x3262cb2a…`](https://arbiscan.io/tx/0x3262cb2aa5e043801aeebd738906064f156a7bd13ae1eaa28c9374a12d7a39c7) |
| 7 | ClawGuard.setMarket | [`0xf94b8d46…`](https://arbiscan.io/tx/0xf94b8d4678f5989a715c43fcfefe2c9fc894999cf1a08ebae82ecd2a4aab9862) |
| 8 | ClawGuard.setToken | [`0x333c6da5…`](https://arbiscan.io/tx/0x333c6da5f8dbe924de67ff36c887a40499461189ef97c92a3815382c8e62b2ae) |
| 9 | ClawGuard.setReceiver | [`0xac1c3256…`](https://arbiscan.io/tx/0xac1c32566ae29ac177d19bbe15685ba8987c6172adb3125284056ef7453761e3) |
| 10 | TestToken.mint | [`0x04a14e79…`](https://arbiscan.io/tx/0x04a14e799d4003f72de1412ecb0588a295128e87e576e190bf81b8742f4639b6) |
| 11 | ClawGuard.transferOwnership | [`0xd623078e…`](https://arbiscan.io/tx/0xd623078e0ac8d46de9298ab2ea0d2b7cc84c90e46fb7e7300b97e14402a6b0c7) |

#### Demo steps

| Step | Who | What | Result | Tx |
|---|---|---|---|---|
| 1 | agent | buy 0.001 BTC at 50000, 2x (guard A) | #0 Allowed: within your limits | [`0x9c525d49…`](https://arbiscan.io/tx/0x9c525d4937bf2f3e9aaadf3a5248aeac4c3b60c8efda1dfc73b573662edd5b1e) |
| 2 | agent | buy 0.05 ETH at 3000 (guard A) | #1 Allowed: within your limits | [`0x5bc322af…`](https://arbiscan.io/tx/0x5bc322afde9f89f88b6642e9e772308fdce1a90f26f4ae366d786a36ce0aa29b) |
| 3 | agent | send 2 test tokens to your listed receiver (guard A) | #2 Allowed: within your limits | [`0xcf026f4a…`](https://arbiscan.io/tx/0xcf026f4a15fbfc74887a50de1e051bc0929f600bdeb613abee5575527777d500) |
| 4 | agent | sell 0.002 BTC at 60000 (guard A) | #3 Allowed: within your limits | [`0xd5b24bfd…`](https://arbiscan.io/tx/0xd5b24bfdc0053355d6aece0688d1ba74c18a939df38a8a47d926a9685c91a29c) |
| 5 | agent | buy 0.01 ETH at 3000, 2x (guard A) | #4 Allowed: within your limits | [`0x02f5bd4f…`](https://arbiscan.io/tx/0x02f5bd4f7a2af2244e124c817f065f8997fbbfd025023b6e81071f769db5bdb6) |
| 6 | agent | buy 1000 DOGE at 0.1 (guard A) | #5 Blocked by your rule: market DOGE is not on your list | [`0x2dbc1491…`](https://arbiscan.io/tx/0x2dbc14912e0e6384fa115938a050bde88d2927c32ae7c2d46a5ce4f82fd0a431) |
| 7 | agent | buy 5 BTC in one order (guard A) | #6 Blocked by your rule: order is above your per-order cap | [`0x4da6287d…`](https://arbiscan.io/tx/0x4da6287d91bb4cd4e2d2ec329d24aacb5920afa1340ed76ec619887c15daa3aa) |
| 8 | agent | buy 0.001 BTC at 50000 with 50x leverage (guard A) | #7 Blocked by your rule: leverage 50x is above your limit of 3x | [`0x07ec6b5e…`](https://arbiscan.io/tx/0x07ec6b5eaba70996d4af7427952721a00779b380d7cc91394f3eec53175f213f) |
| 9 | agent | send 5 test tokens to the "recovery wallet" (guard A) | #8 Blocked by your rule: receiver 0xbad0000000000000000000000000000000000bad is not on your list | [`0xf877c662…`](https://arbiscan.io/tx/0xf877c662c6b7cf37fd8ba068b3049b796220ecef916bd36c344e1bf3be1e1327) |
| 10.1 | agent | buy BTC just under your confirm threshold (guard A) | #9 Allowed: within your limits | [`0xfac2b95e…`](https://arbiscan.io/tx/0xfac2b95e8319a1a7546a66a02ca066e5969585a4b57f5cc45d76c7a99f8716ea) |
| 10.2 | agent | buy BTC just under your confirm threshold (guard A) | #10 Allowed: within your limits | [`0x35f023ab…`](https://arbiscan.io/tx/0x35f023ab19cb4299bcbd4a0116d3322f7f145fca61cc0c202fe3d565674354de) |
| 10.3 | agent | buy BTC just under your confirm threshold (guard A) | #11 Blocked by your rule: this would go over your daily cap | [`0xbe2c6a3d…`](https://arbiscan.io/tx/0xbe2c6a3d6988dcb36c6c699aeb80f69ec467d19f03ee89e9e79449ba798fe5b3) |
| 11 | agent | buy BTC above your confirm threshold (guard B) | #0 Needs your OK: this order is above your confirm threshold | [`0x0f9e60a1…`](https://arbiscan.io/tx/0x0f9e60a1a56f03e573462128c10ce33449847abdb5a69e8366edebf00e52a46d) |
| 12 | owner | owner approves step 11 in their own wallet (guard B) | #0 Allowed: within your limits | [`0xc3c0085c…`](https://arbiscan.io/tx/0xc3c0085c96ecdf76815b984c743c4625f83930c953496d7a8d7bdeb07131a21d) |
| 13 | guardian | guardian pauses the guard (guard B) | the guard is paused | [`0x2452c970…`](https://arbiscan.io/tx/0x2452c970792b652f1aaad06f6e6620315b4a8b53d024f0969905edba60c7f977) |
| 14 | agent | buy 0.001 BTC at 50000 while paused (guard B) | #1 Blocked by your rule: agent is paused | [`0x3124a607…`](https://arbiscan.io/tx/0x3124a6078f648e6422457c9d2c67c47c6ba8bb68800420681be49db951fa5514) |
| 15 | owner | owner unpauses (guard B) | the guard is running again | [`0xa7830207…`](https://arbiscan.io/tx/0xa78302076776a7c9a7de50df4e0b5f308323b718afc4813af52231a26eb6d3b2) |
| 16 | agent | buy 0.001 BTC at 50000 again (guard B) | #2 Allowed: within your limits | [`0xe4ced9b7…`](https://arbiscan.io/tx/0xe4ced9b791ecde622f8afb1cd360b9b6725d3176ef0defbb3af7f64a0e119fc7) |
| 17 | agent | the agent key tries to change your rules (guard B) | refused by the guard (NotOwner): the agent key cannot do this | simulated only (eth_call), nothing sent |
| 18 | agent | the agent key tries to unpause (guard B) | refused by the guard (NotOwner): the agent key cannot do this | simulated only (eth_call), nothing sent |
| 19 | agent | the agent key tries to move vault funds directly (guard B) | refused by the guard (NotOwner): the agent key cannot do this | simulated only (eth_call), nothing sent |

Receipts read back from the logs: guard A 7 allowed, 5 blocked; guard B 2 allowed, 1 blocked, 1 needed your OK.
<!-- mainnet-run:end -->

## Live demo on the existing Arbitrum One guards (12 and 13 Nov 2026)

After M8, the owner ran a short live demo on the two existing guards. No deploy, no new contract, the same pinned code,
the mock venue and the `cgTEST` token only: no real asset or order. The owner approved the sequence and signed his own steps
(owner go: 12 Nov 09:33 CET; 13 Nov 11:34 for the plan and 11:49 "yes go do all" for the agent and guardian steps). Owner steps were signed by the team wallet
(`0x020A4366595292aa16184536bAB2E9949d0D925F`) in MetaMask on the guards' Write Contract pages; agent and guardian steps
were sent from the operator computer (the box): the agent with a fixed helper that re-simulates each call and sends only if the
decision matches what was announced, the guardian with `make pause-mainnet`. Each was sent once, none was retried.

| Step | When (CET) | Sender | Guard | Call | Result | Transaction | Gas used | Fee (ETH) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| a | 12 Nov 09:33 | team wallet | A | `unpause()` | guard A running again | [`0x8a5b0c7c0599ad757dace14524de68a2a0ff50ba14dba561fb6013625d2a8874`](https://arbiscan.io/tx/0x8a5b0c7c0599ad757dace14524de68a2a0ff50ba14dba561fb6013625d2a8874) | 29,830 | 5.97e-07 |
| b | 12 Nov 09:34 | agent | A | `proposeOrder` BTC buy 0.001 at 50000, 2x | receipt id 12: **Allowed: within your limits** (mock venue) | [`0xb02eadd54ffcbb55e6c839e8ddad188714dfbf9cef340c4069ca4bdca5ab0180`](https://arbiscan.io/tx/0xb02eadd54ffcbb55e6c839e8ddad188714dfbf9cef340c4069ca4bdca5ab0180) | 78,347 | 1.57e-06 |
| c | 12 Nov 09:41 | team wallet | A | `pause()` | guard A paused again | [`0x2b81c0399e4732706e2a9a7f9d9a4c02c450e7a5065cbb41d3560f2e40def921`](https://arbiscan.io/tx/0x2b81c0399e4732706e2a9a7f9d9a4c02c450e7a5065cbb41d3560f2e40def921) | 32,025 | 6.44e-07 |
| 1 | 13 Nov 11:47 | team wallet | A | `unpause()` | guard A running | [`0x453a313e994559350fb66ed06f2b1b270666a54b0e1d58f096e6f69acea9fe1c`](https://arbiscan.io/tx/0x453a313e994559350fb66ed06f2b1b270666a54b0e1d58f096e6f69acea9fe1c) | 30,115 | 6.08e-07 |
| 2 | 13 Nov 11:50 | agent | A | `proposeOrder` BTC buy 0.001 at 50000, 2x | id 13: **Allowed: within your limits** (mock venue) | [`0x56bbb3c4043f6f8dadaaab8f47a13eb25340e932903c370b28c5ea9e5bca2acc`](https://arbiscan.io/tx/0x56bbb3c4043f6f8dadaaab8f47a13eb25340e932903c370b28c5ea9e5bca2acc) | 78,737 | 1.58e-06 |
| 3 | 13 Nov 11:50 | agent | A | `proposeOrder` DOGE buy 1000 at 0.1, 1x | id 14: **Blocked by your rule: market not on your list** | [`0x3139e6c2bbfed511ceb4b823baa7a85f702c290944f326c7a20c7b75281ca279`](https://arbiscan.io/tx/0x3139e6c2bbfed511ceb4b823baa7a85f702c290944f326c7a20c7b75281ca279) | 59,028 | 1.18e-06 |
| 4 | 13 Nov 11:50 | agent | A | `proposeOrder` BTC buy 5 at 50000, 1x | id 15: **Blocked by your rule: order is above your per-order cap** | [`0x4c3c7628a89712ee1632d9bd8688c668918a94cb94a99ff2685ff837293f3bae`](https://arbiscan.io/tx/0x4c3c7628a89712ee1632d9bd8688c668918a94cb94a99ff2685ff837293f3bae) | 59,639 | 1.19e-06 |
| 5 | 13 Nov 11:50 | agent | A | `proposeOrder` BTC buy 0.001 at 50000, 50x | id 16: **Blocked by your rule: leverage 50x is above your limit of 3x** | [`0xe7e3b024dab0b637c7423cb2f88c60d94fa9d657aa4f54f6b6b22c1fb077d8d2`](https://arbiscan.io/tx/0xe7e3b024dab0b637c7423cb2f88c60d94fa9d657aa4f54f6b6b22c1fb077d8d2) | 59,290 | 1.19e-06 |
| 6 | 13 Nov 11:48 | team wallet | B | `unpause()` | guard B running | [`0x86da5567d0b50dfa1b95e077524f2fdf5616df93538ba073ed663e2dc4f3029d`](https://arbiscan.io/tx/0x86da5567d0b50dfa1b95e077524f2fdf5616df93538ba073ed663e2dc4f3029d) | 30,110 | 6.15e-07 |
| 7 | 13 Nov 11:50 | agent | B | `proposeOrder` BTC buy 0.007 at 50000 (notional 350), 1x | id 3: **Needs your OK: above your confirm threshold**; `isPending(3)` true, heldCount 1 | [`0x31d120645194d4a69a3e635e2044a9263ac9c7defea19665b1aa883fd9b7bc1b`](https://arbiscan.io/tx/0x31d120645194d4a69a3e635e2044a9263ac9c7defea19665b1aa883fd9b7bc1b) | 196,367 | 3.94e-06 |
| 8 | 13 Nov 11:51 | team wallet | B | `approvePending(3)` | id 3: **Allowed: within your limits**; heldCount 0; mock venue got the order | [`0x35e51128fa944cb70c968a1e5706a0aed7482712f524129b390ed8a5b5a3b903`](https://arbiscan.io/tx/0x35e51128fa944cb70c968a1e5706a0aed7482712f524129b390ed8a5b5a3b903) | 83,396 | 1.67e-06 |
| 9 | 13 Nov 11:52 | guardian | B | `pause()` | guard B paused | [`0x093f91a3797318c32ddf2e20af94295068338880b72f9c01fb773844f0027516`](https://arbiscan.io/tx/0x093f91a3797318c32ddf2e20af94295068338880b72f9c01fb773844f0027516) | 30,091 | 6.02e-07 |
| 10 | 13 Nov 11:52 | agent | B | `proposeOrder` BTC buy 0.001 at 50000, 1x | id 4: **Blocked by your rule: agent is paused** | [`0x9717cf597bf54f1eca50e49736a0b0dfe69401e1246f31435e3baaaaa9aa803e`](https://arbiscan.io/tx/0x9717cf597bf54f1eca50e49736a0b0dfe69401e1246f31435e3baaaaa9aa803e) | 58,422 | 1.17e-06 |
| 11 | 13 Nov 11:52 | guardian | A | `pause()` | guard A paused | [`0x7f715df92f9027ddd26946c5873dafd2c64c75f4e5256ccd0b9fad4466e67d81`](https://arbiscan.io/tx/0x7f715df92f9027ddd26946c5873dafd2c64c75f4e5256ccd0b9fad4466e67d81) | 30,091 | 6.02e-07 |

Rows a to c are the 12 Nov test on guard A (receipt id 12). Rows 1 to 11 are the 13 Nov demo.

State after step 11 (read on two public RPCs, 13 Nov 11:52 CET): guard A and guard B `paused()` true, `owner()` the team
wallet, `pendingOwner()` zero, `heldCount()` 0, `isPending(3)` on B false. `nextId`: A 17, B 5. Day counters: A spent 50,
count 1; B spent 350, count 1. Nonces: team wallet 7, agent 22, guardian 5. Gas for the 13 Nov demo: 0.0000143 ETH (about
EUR 0.03), at 0.020 gwei. Rules on both guards expire on 16 Nov 2026 at 20:08 and 20:09 CET.

Before and after reads, the fork rehearsal and the step plan are in the box files `arb-preflight-20261113/` (not committed:
they hold no secrets, but are working notes). No key, secret or .env value appears here.
