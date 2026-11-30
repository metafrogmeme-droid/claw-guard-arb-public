# Deployments

`contracts/script/Deploy.s.sol` writes one file per chain here:
`deployments/<chainId>.json` with the engine, guard, venue and token addresses. Arbitrum Sepolia
(421614) files are committed and listed in [docs/VERIFY.md](../docs/VERIFY.md): `make demo-sepolia`
writes `421614-A.json` and `421614-B.json` (guard A and guard B) and `421614-demo.json` (every
address and transaction hash of the run; no keys). `421614-C.json` is guard C, deployed from the
operator computer with `DEPLOYMENT_OUT` for the owner's own wallet check (decision U1). Local anvil
files (31337) are git-ignored.

Arbitrum One (42161) files from the M8 run of 9 Nov 2026 are committed the same way:
`42161-A.json` and `42161-B.json` (guard A and guard B) and `42161-demo.json` (every
address and transaction hash of the run; no keys). Broadcast files stay git-ignored;
these JSON files are the record. Sources were verified on Arbiscan on 10 Nov 2026
(Solc v0.8.37+commit.f401782d, optimizer 200, evm cancun):

- Guard A `ClawGuard` https://arbiscan.io/address/0x7cc4D70C036266B72470d796310d699c62B9237b#code
- Guard A `PolicyEngineSol` https://arbiscan.io/address/0xDc81E7f894dd9C7bDbDc10F88e1093Ab00556e26#code
- Guard A `MockPerpVenue` https://arbiscan.io/address/0x89CFdabFc31d2489b26dDa003F22D023d481B27b#code
- Guard A `TestToken` https://arbiscan.io/address/0xD672A07dBB721ba33676C8EF9d472fa299AC5255#code
- Guard B `ClawGuard` https://arbiscan.io/address/0xFF6E344E23EdEE33d3D5E03FB3cDE1340D7d2317#code
- Guard B `PolicyEngineSol` https://arbiscan.io/address/0x372eCb136D1358AACB1307fF857b33e8DC56223D#code
- Guard B `MockPerpVenue` https://arbiscan.io/address/0xe7b491ed798a3E1Ce6B90075860CF63adF8d682B#code
- Guard B `TestToken` https://arbiscan.io/address/0xC55Cc8526073010A80402e05aF37E0f401D0b567#code
