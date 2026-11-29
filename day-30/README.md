# Day 30 — Capstone, part 3: self-audit, demo and the 30-day wrap-up

## What I built

The last piece of **Pramaan** (प्रमाण, "proof"), my app against fake academic certificates in Nepal: a professional **self-audit report** ([`capstone/AUDIT.md`](../capstone/AUDIT.md)) and a **demo walkthrough** ([`capstone/DEMO.md`](../capstone/DEMO.md)). The audit re-checked the contract, the web app and the deploy kit like an attacker, measured test coverage for the first time, found one new issue (F-7) and three untested branches, and fixed all of them. It also closes the challenge: the [root README](../README.md#the-30-day-wrap-up) now has the wrap-up of all 30 days.

Day 28 (design + contract): [day-28](../day-28) · Day 29 (web app + deploy kit): [day-29](../day-29) · design: [DESIGN.md](../capstone/DESIGN.md)

## How it works

An audit is a checklist and a hunt at the same time. Think of a building inspector: they check every item on the list (wiring, exits, fire doors), and they also walk around asking "how would *I* break in?".

1. **Scope and trust model.** Write down every file in scope, every role and exactly what each role can and cannot do (who can make a fake read Valid? who can cancel a real degree?).
2. **Tools.** Tests, fuzzing, end-to-end browser tests, Slither, solhint, `npm audit`, and new today: **`solidity-coverage`**, which shows every line and every `if` branch the tests never run.
3. **Test the tests.** `npm run planted-bugs` plants one real bug at a time; the suite must fail for each.
4. **Manual review** against 13 attacker questions (T1–T13 in the report).
5. **Every finding:** failing test → fix → everything re-run → written up with severity and proof.
6. **Decisions** on every known limit (accept, with the reason and a plan), and a checklist for going to production.

```
                    ┌──────────────── self-audit loop ────────────────┐
 scope + roles ──▶  │ tests · fuzz · e2e · coverage · Slither · lint  │
                    │        planted bugs (do the tests bite?)        │
                    │        manual review: 13 attacker questions     │
                    └───────────────┬─────────────────────────────────┘
                                    ▼
             finding ─▶ failing test ─▶ fix ─▶ re-run all ─▶ AUDIT.md
                                    │
     coverage gap  ─▶ new test ─▶ planted bug proves it can fail
```

### The new finding: F-7 (Low)

The design keeps two roles apart: the **council** polices institutions, **institutions** publish certificates. `addIssuer` already refused the council's own key, but the council could still be **handed over** to an institution's key (`transferOwnership(nebKey)`), to a retired (maybe stolen) key, or to an address that was then registered as an institution while the handover was pending. One stolen laptop would then both publish fakes *and* control theft reports. Now `transferOwnership` refuses institution and retired keys, and `_checkNewKey` also refuses the pending council.

### The coverage gaps

Coverage showed 3 untested branches out of 76. The important one was **inside an earlier security fix** (F-2): the line that stretches a merged compromise window *back* in time. Deleting it would have left early fakes Valid, and no test would have failed. It now has a test and a planted bug.

## Run it yourself

```bash
cd capstone
npm install
npm test               # 61 tests: contract, library, fuzz, app, 9 end-to-end in Chromium (~15 s)
npm run coverage       # line and branch coverage of Pramaan.sol: 100 %
npm run planted-bugs   # plants 40 security bugs one at a time; the tests must catch all 40 (~7 min)
npm run demo           # the contract story: 10,000 results in one transaction, checks, revocation, stolen key
npm run app            # local chain + web app at http://127.0.0.1:4029 (walkthrough: capstone/DEMO.md)
npm run lint && npx hardhat compile && npm run slither && npm audit --omit=dev
```

Live demo on Sepolia from your own laptop with a test-only wallet: [DEMO.md, part C](../capstone/DEMO.md#part-c--live-on-the-sepolia-test-network) and [DEPLOY.md](../capstone/DEPLOY.md).

## Results from my run

```
Tests                 61 passing (13 s): 33 contract, 2 fuzz, 6 library, 11 app, 9 end-to-end
Coverage (Pramaan.sol) 100 % statements · 100 % branches · 100 % functions · 100 % lines
                      (96.05 % branches at the start of the audit: 3 of 76 untested)
Planted bugs          40 of 40 caught (4 new today: F-7 ×2, F-2 stretch-back, revoke reason 0)
Audit findings        7 over Days 28–30: 1 high, 1 medium, 5 low — all fixed, each with a test
Demo (npm run demo)   10,000 results in one transaction: 95,802 gas (9.6 per certificate)
                      check a certificate: 46,166 gas, paid by nobody (a free read)
                      stolen key: fake Valid → Distrusted after the report; the thief's revocation ignored
Deploy kit dry run    deploy 1,805,252 gas · register an institution 120,164 gas (+155 for F-7)
npm audit --omit=dev  0 vulnerabilities
Solhint               0 problems
Slither 0.11.6        0 results (101 detectors)
```

## What I learned

- **Coverage finds the tests you forgot, not the bugs you missed.** 96 % looked great, but one of the missing 4 % was inside a security fix. Coverage plus planted bugs together answer "does a test fail if this line is wrong?".
- **Admin roles need rules at every door, not just the front one.** I blocked the council key from becoming an institution, but not an institution key from becoming the council. Inherited functions like `transferOwnership` are doors too.
- **Not every power should be slow.** Timelocks protect slow, risky changes, but an emergency brake that waits a day lets a thief keep selling fakes. The rule from Day 27 held: emergency powers may only make things *safer*.

## Security notes

1 new finding fixed (F-7, low), 3 coverage gaps closed, 4 new planted bugs caught (40 in total), and every known limit reviewed with a decision. Day 30 QA: [QA.md](QA.md) · full report: [capstone/AUDIT.md](../capstone/AUDIT.md).

## References

- [OpenZeppelin — `Ownable2Step` (access control)](https://docs.openzeppelin.com/contracts/5.x/api/access#Ownable2Step)
- [solidity-coverage](https://github.com/sc-forks/solidity-coverage)
- [Slither — static analyzer for Solidity](https://github.com/crytic/slither)
- [Smart Contract Security Verification Standard (SCSVS)](https://github.com/ComposableSecurity/SCSVS)
- [Trail of Bits — building secure contracts](https://secure-contracts.com/)

## Next

That's the 30 days. The [wrap-up in the root README](../README.md#the-30-day-wrap-up) lists every project, five lessons and what comes next: deploying Pramaan to Sepolia from my laptop and an independent review.
