# Himal Protocol — QA and security review

**Contracts:** `core/CdpEngine.sol` (vaults, stability-fee index, liquidations, bad debt, guardian brake), `core/SavingsVault.sol` (sEUSD, ERC-4626 with virtual shares, own bookkeeping and a 12-hour profit lock), `tokens/EverestDollar.sol` (EUSD, engine-only mint and burn, ERC-3156 flash mint, permit), `tokens/WETH.sol`, `oracle/SafeOracle.sol` + `oracle/EthUsdFeed.sol` (Chainlink-shaped feed for the local network), `amm/HimalPair.sol` (EUSD/WETH constant-product pool), `keepers/FlashLiquidator.sol`, `governance/HimalGov.sol` (HGT, ERC20Votes), `governance/HimalGovernor.sol` (OpenZeppelin Governor), `governance/HimalTimelock.sol` · **Test helpers / attackers:** `contracts/test/TestFlashBorrower.sol`, `contracts/test/AmmManipulator.sol` · **Security focus:** what goes wrong *between* contracts: oracle manipulation with flash mints, flash-loaned governance, callback spoofing, fee routing, rounding across the whole system, and the limits of every privileged role.

## Trust model: who can do what

| Role | Can | Cannot |
|---|---|---|
| Anyone | deposit, mint (≥ 150%), repay, withdraw, liquidate unsafe vaults, cover bad debt, `drip()`, flash-mint ≤ 10M EUSD, swap, save | mint EUSD without collateral, move anyone else's funds |
| HGT governance (via the 2-day timelock) | set the stability fee (≤ 20%/yr), set the debt ceiling (≤ 100M), unpause minting | change the oracle, the collateral, the liquidation rules or the savings vault; touch user funds |
| Guardian multisig | pause new minting **instantly**; cancel a queued proposal | unpause, change any parameter, move any funds |
| Deployer | connect the savings vault **once** | anything after that |
| Engine | mint/burn EUSD, report fees to the savings vault | – (it is code, with no owner) |

## How it was checked

1. **Unit tests** per contract (`Engine`, `Savings`, `Amm`, `Governance` test files): wiring; 150% limits to the wei (0% fee for exact numbers); dust and ceiling limits; withdraw rules; `repayAll` to the last wei; one-time savings connection; bad constructor inputs; 5% for a year → 10,500; 0% fee; 20% compounding for two years → 1.44×; interest making a vault liquidatable; flash fees reaching savers; both liquidation zones; bad debt and covering it; broken prices (stale, clamped); the guardian's powers and their limits; fee changes charging the old fee up to the change.
2. **Governance tests:** a full proposal life cycle (propose → vote → queue → 2-day wait → execute) that changes the fee and unpauses; a passed proposal that tries to break the hard limits and reverts at execution; the guardian cancelling a queued proposal; proposal threshold (9,999 HGT refused) and quorum (4% = 400,000 HGT); voting closing on time; the timelock having no admin.
3. **Attack tests** (`Attacks.test.js`, plus the attack tests in `Savings.test.js`):
   - **Oracle manipulation:** an attacker contract flash-mints 2,000,000 EUSD and dumps it into the pool. The pool says 1 ETH ≈ **$49,500**. In the same transaction it tries to borrow 5,000 EUSD against 1 WETH and to liquidate a healthy vault: both refused, because the engine reads only the oracle. The attack costs it money.
   - **Flash-loaned governance (Beanstalk-style):** 3,000,000 HGT received after a proposal opened counts for **0 votes** (votes are read at the snapshot block).
   - **Hostile takeover:** a whale with 10% of HGT passes a harmful proposal (max fee + a 1-wei ceiling) when nobody else votes. The guardian cancels it in the 2-day window; execution reverts.
   - **Callback spoofing:** a flash loan started by someone else "for" the `FlashLiquidator` reverts (`UntrustedInitiator`); calling `onFlashLoan` directly reverts (`UntrustedLender`); the 500 EUSD inside it are untouched.
   - **Sandwiching a flash liquidation:** after 100 WETH is dumped in front of it, the keeper's transaction reverts instead of losing; `minProfit` is exact to 1 wei.
   - **Profit sniping:** a whale deposits 1,000,000 EUSD (99% of the vault) just before a month of fees (~4,126 EUSD) is dripped, and leaves 2 seconds later with **< 0.5 EUSD** of it.
   - **Unlock griefing:** 72 drips, one every 10 minutes, cannot hold a big reward back.
   - **Inflation attack**, two ways: a direct donation (ignored), and the stronger route through the engine's fee sweep (see F-03).
4. **End-to-end test** (`System.test.js`): half a year of fees, a 22% ETH fall, a keeper with **0 EUSD** liquidating through a flash mint at a profit, the flash fee reaching savers, and the books balancing afterwards.
5. **Invariant fuzzing** (`Invariants.test.js`, fast-check): random sequences of 16 kinds of action (deposit, mint, over-limit mint, repay, repay all, withdraw, price moves and crashes, time jumps of up to 3 days, drip, direct liquidation, flash liquidation, swaps, saving, redeeming, flash mints and donations to the engine, the vault and the pool) by three borrowers, four savers, a trader and two liquidators. After **every** action:
   - I1 the engine holds exactly the WETH its books say, and collateral and debt add up across vaults;
   - I2 **every EUSD is backed**: supply ≤ debt + bad debt, and the gap is only interest not yet dripped plus rounding dust (≤ 10⁻¹² EUSD), so no fee is ever lost either;
   - I3 a vault its owner just changed is at 150% or more;
   - I4 the interest index never falls; bad debt appears only through liquidation;
   - I5 the savings vault is solvent, savers' claims are covered, and **the sEUSD share price never falls**;
   - I6 the pool holds its reserves and k never falls;
   - I7 the flash liquidator never keeps WETH; a flash liquidation never costs the keeper;
   - I8 no vault is ever left with a dust debt (0 or ≥ 100 EUSD).
   25 runs in `npm test`. Also run with `npm run fuzz` (300 runs of up to 40 actions): see the final run below.
6. **Mutation check** (`npm run mutate`): 36 important lines broken on purpose, one at a time, across all contracts (see the list in `scripts/mutate.js`).
7. `npm audit --omit=dev`, `solhint` (recommended rules), `slither`.
8. **Manual review as an attacker:** who can move each price (oracle, pool, share price, interest index) and how fast; rounding direction in every conversion; what each privileged role could do if its key were stolen; every external call and callback; what still works when the price feed is broken.

## Findings

F-01, F-04, F-05 and F-06 came from the design review before the first build, each written as an attack test. F-02 was found in review round 1: its test failed (a 75 EUSD dust debt was left) before the fix. F-03 and F-08 were gaps the tests did not cover, found by reasoning about the mutation check. F-07 and F-09 came from slither in round 2.

| ID | Severity | Found by | Description | Fix | Proving test |
|----|----------|----------|-------------|-----|--------------|
| F-01 | High | Design review | **Pricing collateral from the protocol's own pool.** EUSD can be flash-minted, so anyone can move the EUSD/WETH pool price as far as they like for one transaction (to ~$49,500 per ETH with 2M EUSD). An engine that read that price could be made to lend against fake value or liquidate healthy vaults. | The engine reads only `SafeOracle` (a Chainlink-style feed with staleness, round and band checks). The oracle is **immutable**: not even governance can swap it. The pool's `spotPrice0()` is documented as display-only. | `ORACLE MANIPULATION…`, mutations "stale prices accepted", "clamped prices accepted" |
| F-02 | Medium | Review round 1 | **Liquidation could leave dust debt.** A normal-zone liquidation of half the debt could leave a vault owing less than the 100 EUSD minimum (150 → 75). Vaults that small are not worth anyone's gas to liquidate, so they can quietly turn into bad debt. | If half the debt would leave less than `MIN_DEBT`, the whole vault can be closed at once; otherwise what is left must be 0 or ≥ `MIN_DEBT` (`DustDebt`). | `a partial liquidation never leaves a dust debt… (F-02)`, invariant I8, mutation "liquidation can leave dust (F-02)" |
| F-03 | Medium | Review round 2 (test gap) | **Inflation attack through the fee sweep.** A donation straight to sEUSD is ignored, but EUSD sent to the *engine* is passed to savers as a real reward on the next `drip()`. An attacker with 1 wei in an empty vault can use that to set a high share price. My first inflation test only used a direct donation, so it passed even with the virtual shares removed. | The vault keeps OpenZeppelin's **virtual shares** (`_decimalsOffset() = 6`), so half the "reward" goes to the virtual shares: the attacker loses 5,000 of 10,000 EUSD and the next saver loses nothing (without them, Bob would lose 2,500 of 15,000). A new test covers this route. | `INFLATION via the fee sweep… (F-03)`, mutation "no virtual shares (offset 0)" |
| F-04 | High | Design review | **Flash-loan callback spoofing.** ERC-3156 lets *anyone* start a flash loan with *any* receiver. A borrower that only checks `msg.sender` (the lender) would run attacker-chosen data and pay the fee from its own balance. | `onFlashLoan` checks both the lender (`msg.sender == eusd`) and the initiator (`initiator == address(this)`); `liquidate` is `onlyOwner`; profit is sent out in the same transaction. | `CALLBACK SPOOFING…`, mutations "callback does not check the initiator", "…the lender" |
| F-05 | High | Design review | **Governance capture.** (a) Votes bought or flash-loaned after a proposal opens; (b) a whale passing a harmful proposal when turnout is low. | (a) ERC20Votes checkpoints: votes count at the proposal's snapshot block. (b) A 2-day timelock, a guardian that can **cancel** queued proposals, and **hard limits in code** (fee ≤ 20%, ceiling ≤ 100M, no power over the oracle, collateral or funds). | `FLASH-LOAN GOVERNANCE…`, `HOSTILE TAKEOVER…`, `a passed proposal still cannot break the hard limits…`, mutations "no hard limit on the fee", "the guardian cannot cancel" |
| F-06 | Medium | Design review | **Fee sniping and unlock griefing in sEUSD.** If nobody calls `drip()` for a month, a whale could deposit just before it and take most of a month's fees. And because `drip()` is open to anyone, restarting the unlock clock on every drip would let anyone hold profit back. | Fees unlock in a straight line over **12 hours**; the new end time is an **amount-weighted** average (Day 20's F-05 fix), rounded up. The whale got < 0.5 of ~4,126 EUSD. | `PROFIT SNIPING…`, `UNLOCK GRIEFING…`, mutations "no profit lock", "every report restarts the full clock" |
| F-07 | Low | slither, round 2 | **Divide before multiply in the health checks.** The collateral value was rounded down to whole wei-dollars and then multiplied back up. This rounding favoured the system, so it was safe, but it was not exact. | Health checks now compare the raw products (`collateral × price` against `debt × 1.5e18`), so they are exact; ratios are computed from the same product. | Unit tests at exactly 150%, invariant I3 |
| F-08 | Low | Mutation check | **`minProfit` was not really tested.** In the sandwich test the swap's own minimum output reverted first, so deleting the `minProfit` check went unnoticed (35 of 36 caught). | New assertion: asking for 1 wei more than the exact achievable profit reverts with `NotEnoughProfit`, and the exact amount succeeds. | `SANDWICH…`, mutation "minProfit ignored" (now caught: 36 of 36) |
| F-09 | Low | slither, round 2 | Unindexed address in `SavingsConnected` / `MintPaused` events; an implicitly initialised local in `swapExactIn`. | Events indexed; `zeroForOne` initialised explicitly. | slither: 0 results |

Also checked and fine:
- **Rounding always favours the system.** Debts round up, new normalised debt rounds up, repaid normalised debt and fees round down, seized WETH rounds down, LP shares round down, and the pool's required deposit rounds up. That is exactly why invariant I2 holds to the wei.
- **Reentrancy.** Every state-changing entry point is `nonReentrant`; books are written before tokens move; WETH and EUSD have no transfer hooks.
- **Fee changes** drip first, so past interest is charged at the old fee.
- **Broken price.** Repay, deposit and withdraw-without-debt still work; mint, withdraw-with-debt and liquidate are refused.
- **Pause.** Only new minting stops; flash mints still work, because they create no lasting debt.
- **Donations.** EUSD sent to the pool or to sEUSD is ignored. EUSD sent to the engine goes to savers.

`slither` reports 0 results. The test-only contracts are excluded in `slither.config.json`, as are the `timestamp` detector (the interest index and the profit lock must use time) and `missing-inheritance` (the small local interfaces are deliberate). Each inline silence has its reason next to it: RAY maths in `_accrue` (divide after every product, `dt % 2` is not randomness), zero checks flagged as strict equalities, the RAY constant's 27 digits, the liquidation function's complexity, and the flash liquidator measuring its profit after the loan.

No high or medium issues remain open.

## Known issues (by design, documented)

- **Bad debt has no automatic backstop.** It is shown in `badDebt` and anyone can cover it, but nothing does so automatically. MakerDAO uses a surplus buffer from fees, then sells MKR.
- **The savings rate is not set by anyone.** All fees go to savers, so the rate is fee × debt ÷ savings, which can be very high when few people save (30.6% in the demo). A real protocol sets a savings rate and keeps the rest as a buffer.
- **One collateral, one oracle.** The oracle is trusted: if Chainlink-style data is wrong and still inside its band and fresh, the engine believes it.
- **The guardian is trusted to pause and cancel.** A stolen guardian key can stop new minting and block proposals (a denial of service). It cannot take funds or change parameters. Governance could vote in a new timelock setup to replace it.
- **Fixed 10% liquidation bonus** instead of an auction. In a crash the protocol may pay more than it needs to.
- **Liquidity for keepers.** The `FlashLiquidator` sells only into `HimalPair`. If the pool is thin, liquidations through it fail (anyone can still liquidate with their own EUSD).
- **No slippage helpers on sEUSD** (`depositWithMin`); its price can only rise, so the risk is small.
- **Local test feed.** `EthUsdFeed` is a stand-in for Chainlink on the local network.
- **Not audited.** A teaching build: never use it with real money.

## Final run

```
51 passing
  Invariants: 25 random runs (npm test) → 327 actions, 0 invariant breaks
  Extra: npm run fuzz (300 runs of up to 40 actions) → 5,890 random actions, 202 over-limit mints
         blocked, 61 direct + 58 flash liquidations, 44 bad-debt write-offs, 0 invariant breaks
mutation check (npm run mutate): 36 of 36 broken versions caught
npm audit --omit=dev: found 0 vulnerabilities
solhint: 0 warnings, 0 errors
slither: 75 contracts analyzed, 0 results
```
