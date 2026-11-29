# Day 30 — QA and security review (Pramaan self-audit)

**Scope:** the whole capstone: [`Pramaan.sol`](../capstone/contracts/Pramaan.sol), [`lib/pramaan.js`](../capstone/lib/pramaan.js), the web app in [`capstone/app/`](../capstone/app) and the deploy kit. The full report, with the trust model, the 13 attacker questions, every finding of Days 28–30, gas costs and the production checklist, is [**capstone/AUDIT.md**](../capstone/AUDIT.md). This file is the day's QA log.

**Security focus:** a full self-audit: admin powers and role separation, untested code paths, and a fresh decision on every known limit.

## How it was tested

| Layer | Tool | What it covers |
|---|---|---|
| Contract + library + app | Hardhat + chai, fast-check, Playwright | 61 tests (58 from Days 28–29, 3 new today), all green |
| **Coverage (new)** | `solidity-coverage` (`npm run coverage`) | Every statement, branch and function of `Pramaan.sol` |
| Test of the tests | `npm run planted-bugs` | 40 bugs planted one at a time (36 + **4 new**); the suite must fail for each |
| Deploy kit | dry run on `npx hardhat node` | `deploy:local` + `council add-issuer` with the changed contract |
| Tooling | npm audit · solhint · Slither 0.11.6 | Dependencies, lint, static analysis |
| Manual review | attacker view, 13 questions (AUDIT.md §5) | Roles, keys, Merkle, stolen keys, privacy, web app, outages |

## Findings (found and fixed today)

| ID | Severity | Found by | Description | Fix | Proving test |
|---|---|---|---|---|---|
| F-7 | Low | Manual review (admin powers) | **A council handover could merge the council and an institution key.** `transferOwnership` (inherited from `Ownable2Step`) accepted an institution's key or a retired (stolen) key, and while a handover was pending, `addIssuer` / `rotateKey` accepted the future council's address. One key could then both publish certificates and control theft reports. Only a council mistake triggers it, hence Low. | `transferOwnership` refuses institution and retired keys; `_checkNewKey` also refuses `pendingOwner()`. Cost: +155 gas on `addIssuer`. | `F-7: a council handover can't merge the council and an institution key` (failed before the fix: `Expected transaction to be reverted with custom error 'KeyInUse', but it didn't revert`); planted "council handed to an institution key" and "pending council may be registered as an institution" caught |
| C-1 | Info (test gap) | Coverage | **The F-2 merge reaching back in time was untested.** At the 5-window limit, `if (since < last.since) last.since = since;` stretches the last window back. Removing it would leave early fakes Valid with every test still green. | New test. | `coverage gap: at the window limit, a report reaching further back stretches the last window back`; planted "merged window does not reach back" caught |
| C-2 | Info (test gap) | Coverage | `revoke` with a zero serial or reason `0` was untested (reason 0 is what "not revoked" looks like). | New test. | `coverage gap: only the council may renounce or hand over; revoke refuses a zero serial or reason`; planted "revoke accepts reason 0" caught |
| C-3 | Info (test gap) | Coverage | `renounceOwnership` / `transferOwnership` called by a non-council account were untested. | Same new test. | (same test) |

Coverage of `Pramaan.sol`: **96.05 % → 100 %** branches (statements, functions and lines were already 100 %).

No high or medium findings are open.

## Known issues (reviewed, each with a decision)

All ten known limits (K-1 … K-10 from Days 28–29) were reviewed again. Decisions and reasons are in [AUDIT.md §8](../capstone/AUDIT.md#8-known-limits-accepted). The two that Day 28/29 left "for the Day 30 audit":

| ID | Issue | Decision |
|---|---|---|
| K-3 | No timelock on the council | **No timelock on `reportCompromise`**: it is an emergency brake, and while it waits a thief keeps selling fakes that read Valid. It can only make things safer, and over-distrust is fixed by re-issuing. **Recommended for production:** a 24-hour timelock on `addIssuer` (a brand-new institution), plus a Day 27 monitor on every council event. |
| K-6 | Big QR codes for big batches (QR version 27 for 10,000 certificates) | Accepted for now (scannable at ≥ 4 cm). A short "v2" link that loads the proof from a static batch file is the first item of the next version. |

## Static analysis and dependencies

- `npm audit --omit=dev`: **0 vulnerabilities**.
- `solhint`: **0 problems**.
- `slither`: **0 results** (101 detectors), after the change.

## Final green output

```
  Pramaan — council / single certificates / batches / stolen issuer key / QA findings     30 passing
  Pramaan — Day 30 audit                                                                    3 passing
    ✔ F-7: a council handover can't merge the council and an institution key
    ✔ coverage gap: at the window limit, a report reaching further back stretches the last window back
    ✔ coverage gap: only the council may renounce or hand over; revoke refuses a zero serial or reason
  Fuzz — batches · stolen key timelines                                                    2 passing
  lib/pramaan.js                                                                            6 passing
  Day 29 — QR payload · results CSV                                                        11 passing
  Day 29 — the web app end to end (Chromium + JSON-RPC node)                                9 passing
      Published: batch #1, 6 certificates in one transaction (95,790 gas).

  61 passing (13s)

npm run coverage
  File          |  % Stmts | % Branch |  % Funcs |  % Lines |
  Pramaan.sol   |      100 |      100 |      100 |      100 |

npm run planted-bugs
 1–22  CAUGHT  (Day 28 contract and hashing library bugs)
23. CAUGHT  council handed to an institution key (F-7)
24. CAUGHT  pending council may be registered as an institution (F-7)
25. CAUGHT  merged window does not reach back (F-2 stretch)
26. CAUGHT  revoke accepts reason 0 (looks like 'not revoked')
27–40  CAUGHT  (Day 29 web app bugs)

40 of 40 planted bugs caught

npm run lint            0 problems
npm run slither         . analyzed (10 contracts with 101 detectors), 0 result(s) found
npm audit --omit=dev    found 0 vulnerabilities
deploy:local            Pramaan deployed · gas 1805252 · addIssuer gas 120164
```
