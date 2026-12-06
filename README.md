# 30 Days of Building Blockchain

> **Learn Solidity and smart contract development by building.** 30 days, 27 small, tested and security-reviewed projects (ERC-20 tokens, NFTs, DAO, staking, lending, AMM swap, flash loans, stablecoin, ERC-4626 vault, Next.js dApps) plus a capstone certificate-verification dApp for Nepal and a bonus DeFi protocol. Built with Hardhat and OpenZeppelin. Free, open source, beginner to advanced.

[![License: MIT OR Apache-2.0](https://img.shields.io/badge/license-MIT%20OR%20Apache--2.0-blue)](#license)
![Solidity](https://img.shields.io/badge/Solidity-smart%20contracts-363636?logo=solidity)
![Hardhat](https://img.shields.io/badge/Hardhat-tested-f7df1e)
![Progress](https://img.shields.io/badge/30%20of%2030%20days-complete-success)
![Stars](https://img.shields.io/github/stars/Khadka1996/30-Days-of-Building-Blockchain?style=social)

Part 2 of my blockchain journey. In [Part 1 — Learning Blockchain in 15 Days](https://github.com/Khadka1996/Learning-Blockchain) I learned the concepts, from a single hash to a full-stack dApp ([free 84-page study guide](https://github.com/Khadka1996/Learning-Blockchain/tree/main/guide)).

Now I **build**: one small, complete, tested project every day for 30 days, going from very simple to complex, and finishing with one real app for Nepal. **All 30 days are done:** see [the wrap-up](#the-30-day-wrap-up).

**Dates:** Day 1 is 31 October 2026 · Day 30 is 29 November 2026 · a new project every day at 5:30 pm Nepal time

**Author:** [Manish Khadka](https://khadka-manish.com.np) · [LinkedIn](https://www.linkedin.com/in/manishkhadka1996) · [GitHub](https://github.com/Khadka1996)

![Roadmap of 30 Days of Building Blockchain: Solidity basics, tokens and NFTs, DeFi, full-stack dApps and a capstone](roadmap/roadmap.png)

---

## At a glance

| | Days | Focus | Level |
|---|---|---|:---:|
| **Week 1** | 1–7 | Solidity basics: small contracts, access control, sending ETH safely | 🟢 |
| **Week 2** | 8–14 | Tokens and NFTs as real products | 🟡 |
| **Week 3** | 15–21 | DeFi: staking, lending, swaps, stablecoins, vaults, security | 🟠 |
| **Week 4** | 22–27 | Full-stack dApps: web apps, wallet login, gasless, Layer 2 | 🔴 |
| **Capstone** | 28–30 | One complete dApp for a real problem in Nepal | ⭐ |

**30 days · 27 projects · 1 capstone app · 1 bonus DeFi protocol**

## How every day works

1. **Build:** one focused project with clean, commented code.
2. **Test:** unit tests, plus fuzz and invariant tests where they matter.
3. **Attack and fix:** a security review of the day's code; every bug found is fixed and proven with a test (`QA.md`).
4. **Explain:** a short README in plain words: what it does, how it works, what I learned.
5. **Share:** a daily LinkedIn post with a simple card.

## Full roadmap

More detail for every day (new skills and security focus): **[ROADMAP.md](ROADMAP.md)**

### Week 1 — Solidity building blocks 🟢

| Day | Project | What I build | Status |
|----:|---------|--------------|:------:|
| 01 | [To-do list](day-01) | Add, complete and delete tasks; only you can edit your list | ✅ |
| 02 | [Piggy bank with a time lock](day-02) | Deposit ETH; withdraw only after an unlock date | ✅ |
| 03 | [Voting app](day-03) | Polls with one vote per address and a deadline | ✅ |
| 04 | [Multisig wallet](day-04) | 3 owners; any payment needs 2 approvals | ✅ |
| 05 | [Escrow](day-05) | Money held safely until the buyer receives the item | ✅ |
| 06 | [Crowdfunding](day-06) | Reach the goal or every backer gets a refund | ✅ |
| 07 | [Week 1 recap + deploy kit](day-07) | Review the week; deploy script and Etherscan verification | ✅ |

### Week 2 — Tokens and NFTs as products 🟡

| Day | Project | What I build | Status |
|----:|---------|--------------|:------:|
| 08 | [My own token + faucet](day-08) | An ERC-20 token and a once-a-day faucet | ✅ |
| 09 | [Token vesting](day-09) | Team tokens unlock slowly over 12 months | ✅ |
| 10 | [Airdrop with Merkle proofs](day-10) | 1,000 people can claim; one hash stored on-chain | ✅ |
| 11 | [NFT collection](day-11) | Allowlist mint, public sale, max supply | ✅ |
| 12 | [NFT marketplace](day-12) | List, buy and cancel; creators get royalties | ✅ |
| 13 | [Auction](day-13) | English (rising) and Dutch (falling price) auctions | ✅ |
| 14 | [DAO](day-14) | Token holders vote; passed proposals run after a delay | ✅ |

### Week 3 — DeFi 🟠

Simplified teaching versions; each README explains what a real protocol adds.

| Day | Project | What I build | Status |
|----:|---------|--------------|:------:|
| 15 | [Staking with rewards](day-15) | Lock tokens, earn rewards every second | ✅ |
| 16 | [Mini lending pool](day-16) | Deposit, borrow against collateral, liquidations | ✅ |
| 17 | [Swap with a router](day-17) | Swap pools and multi-hop routes A → B → C | ✅ |
| 18 | [Flash loans](day-18) | Borrow and repay in one transaction | ✅ |
| 19 | [Mini stablecoin](day-19) | Lock ETH, mint a dollar-pegged coin | ✅ |
| 20 | [Yield vault](day-20) | ERC-4626 vault that shares profit fairly | ✅ |
| 21 | [Security & upgrades day](day-21) | Fuzz and invariant attacks on Week 3; a safe UUPS upgrade | ✅ |

### Week 4 — Full-stack dApps 🔴

| Day | Project | What I build | Status |
|----:|---------|--------------|:------:|
| 22 | [Next.js dApp](day-22) | A web app for the Week 1 contracts with wallet connect | ✅ |
| 23 | [Reading events](day-23) | A live activity feed and simple indexer | ✅ |
| 24 | [Sign in with Ethereum](day-24) | Log in with a wallet instead of a password | ✅ |
| 25 | [Gasless transactions](day-25) | Users act without ETH; a relayer pays the gas | ✅ |
| 26 | [Layer 2 & cross-chain](day-26) | Compare costs on two chains and send messages between them | ✅ |
| 27 | [Monitoring & alerts](day-27) | A dashboard that watches a contract and flags unusual activity | ✅ |

### Days 28–30 — Capstone ⭐

| Day | Project | What I build | Status |
|----:|---------|--------------|:------:|
| 28 | [Capstone, part 1](day-28) | Design and contracts for a dApp for a real problem in Nepal | ✅ |
| 29 | [Capstone, part 2](day-29) | The web app, end-to-end tests and a deploy kit | ✅ |
| 30 | [Capstone, part 3](day-30) | Self-audit, live demo on a test network, 30-day wrap-up | ✅ |

### Bonus ⭐ — Himal Protocol

| | Project | What I build | Status |
|---:|---------|--------------|:------:|
| + | [Himal Protocol](himal-protocol) | Week 3's DeFi parts wired into one protocol: EUSD stablecoin with stability fees and flash mints, sEUSD savings vault, EUSD/WETH pool, zero-capital flash liquidator, HGT governance with a 2-day timelock and a guardian; attacked as a whole | ✅ |

## The 30-day wrap-up

**Finished on 29 November 2026.** 30 days, 27 projects and one capstone app, each one tested, attacked and explained in plain words.

### What I built

- **Week 1 — Solidity building blocks:** [to-do list](day-01) · [time-locked piggy bank](day-02) · [voting](day-03) · [2-of-3 multisig](day-04) · [escrow](day-05) · [crowdfunding](day-06) · [recap + Sepolia deploy kit](day-07)
- **Week 2 — tokens and NFTs:** [ERC-20 + faucet](day-08) · [vesting](day-09) · [Merkle airdrop](day-10) · [NFT collection](day-11) · [NFT marketplace with royalties](day-12) · [English and Dutch auctions](day-13) · [DAO with a timelock](day-14)
- **Week 3 — DeFi:** [staking](day-15) · [lending + liquidations](day-16) · [swap router](day-17) · [flash loans](day-18) · [stablecoin](day-19) · [ERC-4626 vault](day-20) · [fuzz attacks + UUPS upgrade](day-21)
- **Week 4 — full-stack dApps:** [Next.js dApp](day-22) · [event feed + indexer](day-23) · [Sign in with Ethereum](day-24) · [gasless meta-transactions](day-25) · [Layer 2 + cross-chain messages](day-26) · [monitoring + alerts](day-27)
- **Capstone — [Pramaan (प्रमाण)](capstone):** tamper-proof academic certificates for Nepal. A board publishes 10,000 exam results in one transaction (95,802 gas); an employer or embassy scans the QR and sees Valid, Revoked, Distrusted or Not found in seconds, for free, with no personal data on-chain. [Design + contract](day-28) · [web app + deploy kit](day-29) · [self-audit + demo](day-30) ([AUDIT.md](capstone/AUDIT.md), [DEMO.md](capstone/DEMO.md)): 61 tests, 100 % branch coverage of the contract, 40 of 40 planted bugs caught, 7 findings all fixed.

### 5 lessons

1. **A test that can't fail proves nothing.** Planting real bugs on purpose (and, on Day 30, measuring coverage) found weak tests that "green" alone never showed.
2. **The worst bugs live in the seams.** Most findings were not in the maths but between parts: a page trusting the QR instead of the chain (Day 29), one stuck message freezing a whole bridge (Day 26), a role allowed in through an inherited function (Day 30).
3. **Plan for the stolen key.** Multisig (Day 4), timelocks (Day 14), a guardian that can only pause (Day 27) and compromise windows (Day 28): assume a key will leak and decide in advance what it can and cannot do.
4. **Put fingerprints on-chain, not data.** One Merkle root holds 1,000 airdrop claims (Day 10) or 10,000 certificates (Day 28); hashes with a salt keep people's data private.
5. **Slow for risky changes, instant for safety.** Upgrades and admin changes wait behind a timelock; an emergency brake that only makes things safer must work at once.

### Next steps

- Deploy Pramaan to the **Sepolia** test network from my own laptop and run the live demo ([DEMO.md, part C](capstone/DEMO.md#part-c--live-on-the-sepolia-test-network)).
- Ask for an **independent review** of Pramaan, and build the short "v2" QR link (see [AUDIT.md §10](capstone/AUDIT.md#10-before-real-certificates-go-on-pramaan)).
- Re-write the key tests in **Foundry** on my own machine, and turn the 30 READMEs into the promised PDF guide.

### Bonus: Himal Protocol

After the 30 days I wired Week 3's parts into **one DeFi protocol**: **[himal-protocol](himal-protocol)**. Borrowers lock WETH and mint EUSD, paying a stability fee that flows to sEUSD savers. A keeper with **0 EUSD** liquidates unsafe vaults through a flash mint and the EUSD/WETH pool. HGT holders change parameters only inside hard limits and after a 2-day timelock, and a guardian can only pause or cancel. It has 9 contracts and 51 tests. Random-action fuzzing across the whole protocol (5,890 actions, 119 liquidations, 0 invariant breaks) checks that every EUSD stays backed and savers never lose. The mutation check catches 36 of 36 planted bugs, and 9 findings were all fixed ([QA.md](himal-protocol/QA.md)).

## How it runs

- Every project is built and tested on a **local blockchain (Hardhat)**, so every result is real and repeatable.
- **Live test-network deployments** (Sepolia) are done from my own laptop with a test-only wallet and free faucet ETH. No real money, and no private keys in this repository.
- **Foundry** is practised on my own machine; the daily runs use Hardhat with fast-check fuzzing.

## Repository structure

```
30-Days-of-Building-Blockchain/
├── ROADMAP.md         # detailed plan for every day
├── roadmap/           # roadmap banner
├── day-01/            # one folder per day
│   ├── README.md      # what I built, how it works, results
│   ├── contracts/     # Solidity
│   ├── test/          # tests
│   ├── QA.md          # security review: bugs found → fixes
│   └── card/          # the day's LinkedIn card
├── ...
└── tools/             # shared templates (card design, post style)
```

## Tech stack

Solidity · Hardhat · OpenZeppelin · ethers.js · fast-check · Next.js · wagmi / viem · Sepolia test network (no real money)

## Follow along

A new project every day on [LinkedIn](https://www.linkedin.com/in/manishkhadka1996).

## FAQ

**Is this good for a beginner learning Solidity?** Yes. Day 1 is a to-do list contract; every day adds one idea, and each folder explains the code in plain words.

**Which tools does it use?** Hardhat for tests and deployment, OpenZeppelin Contracts, ethers.js, fast-check for fuzzing, Next.js with wagmi and viem for the dApps, and the Sepolia test network (no real money).

**Is the code production-ready?** No. These are teaching projects. Each `QA.md` lists the bugs found and fixed, but nothing here is audited. Do not deploy it with real funds without an independent review.

**What is the capstone?** [Pramaan](capstone), a tamper-proof academic certificate verifier for Nepal.

**Where do I start?** [Day 1](day-01), or read the [ROADMAP](ROADMAP.md) first. Part 1 is [Learning Blockchain in 15 Days](https://github.com/Khadka1996/Learning-Blockchain).

## License

Dual-licensed under either the [MIT License](LICENSE-MIT) or the [Apache License 2.0](LICENSE-APACHE), at your option. Contributions are accepted under the same terms. Third-party code (OpenZeppelin Contracts) keeps its own MIT license.

## Cite this project

See [CITATION.cff](CITATION.cff). If this helped you, a ⭐ star on the repo helps other learners find it.

<!-- keywords: solidity tutorial, smart contract projects, learn blockchain development, hardhat, openzeppelin, ethereum dapp, defi, erc20, erc721, erc4626, dao, flash loan, stablecoin, nepal -->
