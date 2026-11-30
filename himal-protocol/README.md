# Himal Protocol — a mini DeFi protocol

**Bonus build after the 30 days.** Week 3 built DeFi parts one by one: staking, lending, a swap, flash loans, a stablecoin, a vault, governance. Real protocols are not one contract; they are many contracts that trust each other in exact, limited ways. So I wired the parts together into **one protocol** and attacked it as a whole.

**Himal Protocol** has 9 contracts (about 1,200 lines of Solidity):

| Contract | What it does | Built on |
|---|---|---|
| `CdpEngine` | Lock WETH, mint **EUSD**, pay a yearly **stability fee**, get liquidated under 150% | Day 19 stablecoin + new interest index |
| `EverestDollar` (EUSD) | The stablecoin. Only the engine can mint it. Anyone can **flash-mint** up to 10M for 0.05% (ERC-3156) | Days 8, 18, 19 |
| `SavingsVault` (sEUSD) | ERC-4626 vault: savers earn **every fee borrowers pay** | Day 20 |
| `HimalPair` | EUSD/WETH pool, x × y = k, 0.3% fee | Day 17 |
| `FlashLiquidator` | Closes unsafe vaults in one transaction **with zero capital** | Day 18 |
| `SafeOracle` | The only price the protocol reads: fresh, finished round, inside the feed's band | Day 19 |
| `HimalGov` (HGT) | Governance token with vote checkpoints (ERC20Votes) | Day 14 |
| `HimalGovernor` | OpenZeppelin Governor: propose, vote, quorum 4% | Day 14 |
| `HimalTimelock` | Every passed proposal waits **2 days**; the guardian can cancel | Day 14 |

## How it works

```mermaid
flowchart LR
    B[Borrower] -->|lock WETH| E[(CdpEngine)]
    E -->|mint EUSD| B
    B -->|repay + fee| E
    E -->|drip: fees as new EUSD| S[(SavingsVault<br/>sEUSD)]
    Sv[Saver] -->|deposit EUSD| S
    K[Keeper] -->|flash-mint EUSD| L[FlashLiquidator]
    L -->|liquidate: repay debt,<br/>get WETH + 10%| E
    L -->|sell WETH| P[(HimalPair<br/>EUSD/WETH)]
    O[SafeOracle<br/>Chainlink-style] -->|ETH/USD| E
    G[HGT holders] -->|vote| Gv[Governor] -->|2-day timelock| E
    Gd[Guardian multisig] -.->|pause minting only| E
    Gd -.->|cancel a queued proposal| T[Timelock]
```

1. **Borrow.** Lock WETH and mint EUSD, keeping your WETH worth at least **150%** of your debt. At $2,000 per ETH, 10 WETH lets you mint up to 13,333 EUSD.
2. **Pay a fee.** Your debt grows every second by the **stability fee** (5% a year at the start). The engine does not loop over users. It keeps one shared **index**, `rate`, that starts at 1.0 and compounds every second. Your debt = your *normalised* debt × `rate`. This is how MakerDAO and Aave do it.
3. **Savers earn it.** Every `drip()` mints the new interest as EUSD straight into the savings vault. Savers earn exactly what borrowers pay, no more. The fee is spread over *all* the debt but shared only by the people who save, so the savings rate is **fee × debt ÷ savings**. In the demo, 100,000 EUSD saved against 640,000 EUSD of debt earned **30.6% in a year** while borrowers paid 5%.
4. **Liquidate.** Under 150%, anyone can repay up to half the debt and receive that value **plus 10%** in WETH. Under 110% the vault is closed in one go, and any debt the WETH cannot cover becomes `badDebt`, shown on-chain where anyone can see it. Anyone can burn EUSD to cover it.
5. **With no money at all.** The `FlashLiquidator` flash-mints the EUSD it needs, liquidates, sells the WETH in the pool, repays the flash mint plus its fee, and keeps the profit. If any step fails, the whole transaction reverts.
6. **Governance.** HGT holders vote to change the fee or the debt ceiling. A passed proposal waits 2 days in the timelock before it runs. The code itself caps what governance can do: the fee can never go above 20% a year and the ceiling never above 100M EUSD. Nobody, not even governance, can change the oracle or the collateral, or touch user funds.
7. **Emergency brake.** The guardian multisig can **pause new minting** instantly. That is all it can do. Repaying, depositing, withdrawing and liquidating keep working, and only governance can release the brake (2-day timelock). The guardian can also cancel a queued proposal.

Think of a village cooperative. Members borrow against their gold (WETH) and pay 5% a year. That interest goes straight to the members who keep savings in the cooperative. If gold falls and a loan is no longer safe, anyone can repay part of it and take that value in gold plus 10% for their trouble. The members vote on the interest rate, but every vote is announced two days before it takes effect. The treasurer can lock the loan window in an emergency, but can never open the safe.

## Run it yourself

```bash
git clone https://github.com/Khadka1996/30-Days-of-Building-Blockchain.git
cd 30-Days-of-Building-Blockchain/himal-protocol
npm install --legacy-peer-deps
npm test          # 51 tests: unit, attacks, governance, end-to-end, and 25 random invariant runs
npm run demo      # a year of borrowing and saving, a governance vote, a crash, an attack, the brake
npm run fuzz      # 300 random runs of up to 40 actions across the whole protocol (~2 minutes)
npm run lint      # solhint
npm run slither   # needs: pip install slither-analyzer
npm run mutate    # breaks 36 important lines one at a time; the tests must catch each (~6 minutes)
```

## Results from my run

```
51 passing

=== 2. Borrow, provide liquidity, save (ETH = $2,000, fee 5% a year) ===
Alice locks 10 WETH, mints 12,000 EUSD              gas used: 236900
  collateral ratio                                  166.67%
LP pools 500,000 EUSD + 250 WETH                    gas used: 206835
Saver deposits 100,000 EUSD into sEUSD              gas used: 101145

=== 3. One year passes: borrowers pay 5%, savers earn it ===
drip(): interest minted to the savings vault        gas used: 100633
Alice now owes                                      12,600.84 EUSD
Saver's 100,000 EUSD earned                         +30,600.01 EUSD (30.60%)
  why more than 5%: savers get the fee on ALL debt  642,643 EUSD debt vs 100,000 saved
EUSD supply vs debt owed (every EUSD backed)        642,600 <= 642,643

=== 4. Governance: HGT holders raise the fee to 10% ===
propose                                             gas used: 76125
vote For (1,000,000 HGT, quorum 400,000)            gas used: 83427
queue in the timelock (after 50,400 blocks)         gas used: 145228
execute (after the 2-day delay)                     gas used: 167748
  stability fee is now                              10% a year

=== 5. ETH falls to $1,550: a keeper with 0 EUSD cleans up ===
ETH price: oracle / still in the pool               $1,550 / $2,000
Alice's ratio                                       122.97% (< 150%: liquidatable)
keeper's EUSD before                                0.00
flash-mint 6,303 → liquidate → sell WETH → repay    gas used: 301721
keeper's profit (10% bonus + selling at the pool's higher price)
                                                    +2,456.74 EUSD
Alice's ratio after                                 135.93%
flash fee waiting for savers                        3.15 EUSD

=== 6. Attack: flash-mint 2,000,000 EUSD to fake the ETH price ===
ETH price in the pool during the attack             $49,528
ETH price the engine uses (Chainlink-style)         $1,550
borrow 5,000 EUSD against 1 WETH at the fake price  refused (Unhealthy)
liquidate a healthy vault (310%) at the fake price  refused (StillHealthy)
attacker's cost (flash fee + 2 × 0.3% swap fees)    -3,374.10 EUSD

=== 7. ETH crashes to $900: closing zone and bad debt, in the open ===
Bob: 20 WETH ($18,000) for                          20,000.00 EUSD of debt (90%)
liquidator repays 16,363.64 EUSD, takes all 20 WETH gas used: 184455
bad debt written off (visible on-chain)             3,636.36 EUSD
anyone can burn EUSD to cover it                    gas used: 41488
bad debt now                                        0.00 EUSD

=== 8. Emergency: the guardian pulls the brake ===
guardian pauses minting                             gas used: 44657
Alice tries to mint 100 EUSD                        refused (MintingPaused)
Alice repays 1,000 EUSD while paused                works
guardian tries to unpause                           refused: only governance (2-day timelock)
```

Fuzz (`npm run fuzz`, 300 random runs of up to 40 actions across the whole protocol): **5,890 actions, 202 over-limit mints blocked, 61 direct + 58 flash liquidations, 44 bad-debt write-offs, 0 invariant breaks**.

solhint: 0 warnings · npm audit: 0 vulnerabilities · slither: 0 results · mutation check: 36 of 36 broken versions caught

## What I learned

- **Composition is where the risk is.** Every part was tested on its own in Week 3. Wired together, new questions appeared. Can a flash mint of the protocol's own coin fake the price it lends against? Can a fee sweep pump the savings vault? Can someone else start a flash loan "for" my liquidator? Each one is now a test.
- **Never price collateral from your own pool.** One flash mint of 2,000,000 EUSD made the pool say 1 ETH = **$49,528** for one transaction. The engine reads only the Chainlink-style oracle, so nothing happened, and the attack cost the attacker 3,374 EUSD.
- **One index beats a loop.** The stability fee touches every vault every second, but no code loops over vaults: one compounding `rate` does it. Rounding debts up and fees down is what keeps "every EUSD is backed" true to the last wei, checked after every one of 5,000+ random actions.
- **Give every role the smallest possible power.** Governance can change two numbers, inside hard limits, after 2 days. The guardian can only make things safer (pause, cancel). A hostile whale passed a harmful proposal in my tests, and the guardian cancelled it before it could run.

## Security notes

Nine findings from the review (three high, three medium, three low), all fixed or covered, each proven with a test. Known design limits are listed too: bad debt has no automatic backstop, the guardian and oracle are trusted, and there is a single collateral. See **[QA.md](QA.md)**.

## What a real protocol adds

- **A surplus buffer and a backstop.** MakerDAO keeps part of every fee as a buffer that covers bad debt first, and mints and auctions MKR if the buffer is not enough. Here, bad debt only stays visible until someone covers it.
- **A savings-rate setting.** MakerDAO's DSR is a parameter, so savers are not paid 30% when few people save. The difference goes to the buffer.
- **Many collateral types**, each with its own ratio, fee, ceiling and oracle (`ilks` in Maker, reserves in Aave).
- **Liquidation auctions** (Maker's Dutch "clipper") instead of a fixed 10% bonus, so the protocol gets the best price in a crash.
- **More than one liquidity source.** Keepers sell through aggregators and many pools, not one.
- **A professional audit, a bug bounty and formal verification**, before any real money.

## References

- [MakerDAO — The Maker Protocol (Vat, Jug rate accumulator, DSR, Clipper)](https://docs.makerdao.com/)
- [EIP-3156 — Flash Loans](https://eips.ethereum.org/EIPS/eip-3156)
- [EIP-4626 — Tokenized Vaults](https://eips.ethereum.org/EIPS/eip-4626)
- [OpenZeppelin — Governor and TimelockController](https://docs.openzeppelin.com/contracts/5.x/governance)
- [Chainlink — Using Data Feeds safely (staleness, min/max answers)](https://docs.chain.link/data-feeds)
- [Uniswap v2 — Core whitepaper (constant product, minimum liquidity)](https://uniswap.org/whitepaper.pdf)
- [Rekt — Beanstalk (a flash-loaned governance attack)](https://rekt.news/beanstalk-rekt/)
- [samczsun — So you want to use a price oracle](https://www.paradigm.xyz/2020/11/so-you-want-to-use-a-price-oracle)
