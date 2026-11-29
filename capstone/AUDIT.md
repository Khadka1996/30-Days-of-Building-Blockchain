# Pramaan — self-audit report

**Project:** Pramaan (प्रमाण, "proof"): tamper-proof academic certificates for Nepal
**Author and auditor:** Manish Khadka (a self-audit: the same person wrote and reviewed the code)
**Date:** 29 November 2026 (Day 30 of 30 Days of Building Blockchain)
**Code reviewed:** commit `3f49f91` (end of Day 29) plus the Day 30 fixes in this commit
**Result:** 7 findings in total over Days 28–30 (1 high, 1 medium, 5 low), **all fixed and proven by a test**. No high or medium issue is open. 10 known limits are accepted and explained in section 8.

> A self-audit is not a substitute for an independent audit. Section 10 lists what must happen before Pramaan holds real certificates.

---

## 1. Scope

| Part | Files | Lines |
|---|---|---:|
| Smart contract | [`contracts/Pramaan.sol`](contracts/Pramaan.sol) | 315 |
| Hashing library (used by the portal, the verifier and the scripts) | [`lib/pramaan.js`](lib/pramaan.js) | 91 |
| Web app | [`app/src/`](app/src) (`chain.js`, `codec.js`, `portal.js`, `verify.js`), [`app/public/*.html`](app/public), [`app/server.js`](app/server.js) | 857 |
| Deploy kit | [`scripts/deploy.js`](scripts/deploy.js), [`scripts/council.js`](scripts/council.js), [`DEPLOY.md`](DEPLOY.md) | 81 + docs |

Out of scope: OpenZeppelin `Ownable2Step` and `MerkleProof` (v5.0.2, audited upstream), viem, ethers, jsQR and qrcode (third-party libraries), the chain itself, and the host that serves the app.

## 2. What the system does (short)

An institution (NEB, Tribhuvan University, …) publishes a **fingerprint** of each certificate, one at a time or a whole exam result as one Merkle root. The fingerprint is `keccak256(issuerId, every printed field, a random 32-byte salt)`. The salt and the details live only in the QR code on the paper. A verifier scans the QR, the page recomputes the fingerprint and asks the contract: **Valid**, **Revoked**, **Distrusted** (made with a stolen key) or **Unknown** (never published, or the paper was changed). No personal data is on-chain. Full design: [DESIGN.md](DESIGN.md).

## 3. Trust model and admin powers

| Role | Can | Can not |
|---|---|---|
| **Council** (owner, meant to be a 2-of-3 Safe multisig) | Register an institution · suspend / reinstate it · rotate its key · report a stolen key with a start time `since` (≤ 180 days back) · hand the council over in two steps | Issue or revoke any certificate · renounce ownership (F-3) · hand the council to an institution key or a retired key (**F-7**) · bring back a retired key (F-4) |
| **Institution key** (one per institution) | Issue single certificates and batches · revoke its own certificates and batches | Touch another institution's records or batches · act while suspended · act in the block its key was installed |
| **Verifier** (anyone) | Read every status for free | Write anything |

**What a dishonest council could do:** report a `since` that is too early (real certificates become Distrusted, and must be re-issued), register a fake institution under a new name, or suspend a real one. It can **never make a fake read Valid under a real institution's name** and never cancel a real certificate. Every council action is a public event, so a monitor (Day 27) sees it in the next block.

**Why there is no timelock on the council:** a timelock is right for slow, risky changes (Days 14 and 27), but `reportCompromise` is an *emergency brake*: while it waits, a thief keeps selling fakes that read Valid. Day 27's rule applies: the emergency key may only make things *safer* (distrust, suspend), and the change it can cause is reversible by re-issuing. For production, a 24-hour timelock on `addIssuer` (a brand-new institution) is recommended (section 10).

## 4. Method

| Step | Tool / approach | Result |
|---|---|---|
| Unit and integration tests | Hardhat + chai: 33 contract tests, 6 library tests, 11 app tests | all green |
| Property-based fuzzing | fast-check: 60 random batches (180 checks), 40 random stolen-key timelines (~200 records), 200 QR round trips, 500 random strings, 300 random CSV tables | 0 wrong answers |
| End-to-end | Playwright (Chromium) against a real Hardhat JSON-RPC node: 9 tests | all green |
| **Line and branch coverage (new today)** | `solidity-coverage` | **100 % statements, 100 % branches, 100 % functions** of `Pramaan.sol` (it was 96.05 % branches at the start of the audit) |
| Test of the tests | `npm run planted-bugs`: one real bug planted at a time | **40 of 40 caught** (18 contract + 4 library from Day 28, 14 web app from Day 29, 4 new today) |
| Static analysis | Slither 0.11.6 (101 detectors), solhint | 0 results, 0 problems |
| Dependencies | `npm audit --omit=dev` | 0 vulnerabilities |
| Manual review | Line by line, as an attacker, against the checklist in [`tools/README.md`](../tools/README.md) and the threat list in section 5 | 7 findings over three days |

**Severity scale:** *High*: a fake can read Valid, or a real certificate can be cancelled or hidden, without a stolen council. *Medium*: the same, but only after another key is stolen, or the system can be locked. *Low*: breaks a design rule or needs an admin mistake. *Info*: no security effect.

## 5. Threats checked

| # | Question an attacker asks | Answer | Proof |
|---|---|---|---|
| T1 | Can I edit a real certificate (grade, name, date)? | No: the fingerprint changes → Unknown | D-01, demo step 4, e2e "forged grade" |
| T2 | Can I invent a certificate or a university? | No: only council-registered keys can publish | D-02 |
| T3 | Can I overwrite or squat someone's record? | No: one record per (institution, serial); a thief's squats can be re-issued | D-03, D-04 |
| T4 | Can I reuse another institution's batch, or pass an inner Merkle node as a leaf? | No: issuer id in the leaf (F-1), double-hashed leaves | D-05 |
| T5 | Can a small college make the page say "issued by NEB"? | No: the page shows the batch's **on-chain** owner (F-5) | e2e F-5 |
| T6 | I stole an institution key: do my fakes stay valid? Can I cancel real degrees? | No and no: compromise window → Distrusted; revocations inside it are ignored | D-06 … D-08, fuzz |
| T7 | Can the 6th stolen key go unreported? | No: windows merge at the limit (F-2); merging back in time is now tested | F-2, new coverage test |
| T8 | Can one key end up both council and institution? | **It could, through a council handover. Fixed today (F-7)** | F-7 |
| T9 | Can the council be locked or lost? | No renounce (F-3); two-step handover | F-3 |
| T10 | Can I learn a student's name or grade from the chain? | No: 32-byte salt per certificate; only hashes on-chain; the link's `#fragment` never reaches a server | D-12, D-27 |
| T11 | Can I attack the page (XSS, CSV injection, junk QR, look-alike site)? | No: `textContent` + strict CSP, formula escaping, strict decoder, host warning | D-15 … D-26 |
| T12 | Can an outage make a real certificate look fake? | No: errors say "Could not check", never "Not found" | D-18 |
| T13 | Re-entrancy, unchecked calls, overflow, loops that grow without limit? | The contract makes **no external calls** and holds no ETH; Solidity 0.8 checks maths; the only loop is over ≤ 5 windows | Slither 0 results |

## 6. Findings

| ID | Severity | Found | Title | Status |
|---|---|---|---|---|
| F-5 | **High** | Day 29 | The verifier showed the institution named **in the QR**, not the batch's on-chain owner: a rogue college could sell "NEB" certificates | Fixed · [day-29/QA.md](../day-29/QA.md) |
| F-2 | **Medium** | Day 28 | A 6th stolen key could not be reported (hard cap on windows), so the thief's fakes would stay Valid for ever | Fixed · [day-28/QA.md](../day-28/QA.md) |
| F-1 | Low | Day 28 | Another institution could re-publish NEB's Merkle root as its own | Fixed · [day-28/QA.md](../day-28/QA.md) |
| F-3 | Low | Day 28 | The council could renounce ownership and nobody could report a stolen key again | Fixed · [day-28/QA.md](../day-28/QA.md) |
| F-4 | Low | Day 28 | A retired (stolen) key could be registered again | Fixed · [day-28/QA.md](../day-28/QA.md) |
| F-6 | Low | Day 29 | Hidden buttons ("Switch network", test-wallet picker) were visible | Fixed · [day-29/QA.md](../day-29/QA.md) |
| **F-7** | **Low** | **Day 30** | **A council handover could merge the council and an institution key** | **Fixed today** |

### F-7 (Low): a council handover could merge the council and an institution key

**Where:** `Pramaan.sol`, `transferOwnership` (inherited from `Ownable2Step`) and `_checkNewKey`.

**What was wrong.** The design keeps the two roles apart: the council registers and polices institutions, institutions publish. `addIssuer` already refused the *current* council key, but two paths were open:
1. `transferOwnership(nebKey)` was accepted, so after `acceptOwnership` NEB's key would be both the council and an issuer. One stolen laptop could then publish fakes **and** decide which reports of theft are made, or quietly report a "theft" at a rival institution.
2. While a handover was pending, the **future** council address could be registered as an institution (`addIssuer` and `rotateKey` checked `owner()` but not `pendingOwner()`). It also allowed handing the council to a **retired, possibly stolen** key.

**Who could trigger it:** only the council, by mistake (a copy-paste of the wrong address in a Safe transaction). That is why it is Low, not Medium: no outsider can do it, but a single mistake would remove the protection the whole design relies on.

**Fix.** `transferOwnership` refuses any address that is an institution key or a retired key, and `_checkNewKey` also refuses `pendingOwner()`:

```solidity
function transferOwnership(address newOwner) public override onlyOwner {
    if (issuerOfKey[newOwner] != 0 || retiredKey[newOwner]) revert KeyInUse(newOwner);
    super.transferOwnership(newOwner);
}
// in _checkNewKey:
if (issuerOfKey[key] != 0 || retiredKey[key] || key == owner() || key == pendingOwner()) revert KeyInUse(key);
```

**Proof.** Test `F-7: a council handover can't merge the council and an institution key` failed before the fix (`Expected transaction to be reverted with custom error 'KeyInUse', but it didn't revert`) and passes after. Two planted bugs (one for each check) are caught. Cost: `addIssuer` went from 120,009 to 120,164 gas (+155, one extra storage read).

### Coverage gaps closed (Info)

Running `solidity-coverage` for the first time showed **3 untested branches** out of 76:
- **The F-2 merge reaching back in time** (`if (since < last.since) last.since = since;`). This is inside a security fix: if someone deleted that line, a 6th report whose theft started earlier would leave the early fakes Valid, and **no test would have failed**. New test + planted bug ("merged window does not reach back") now catch it.
- `revoke` with a zero serial or reason `0` (reason 0 is what an empty revocation looks like, so it must never be stored). New test + planted bug.
- `renounceOwnership` / `transferOwnership` called by a non-council account. New test.

Result: **100 % statements, branches and functions** for `Pramaan.sol`.

## 7. Built-in defences

All 28 defences (D-01 … D-28) are listed with their attack, their defence and the planted bug that proves the test can fail in [day-28/QA.md](../day-28/QA.md) (contract and library) and [day-29/QA.md](../day-29/QA.md) (web app and deploy kit).

## 8. Known limits (accepted)

Reviewed again today; each has a decision.

| ID | Limit | Decision |
|---|---|---|
| K-1 | Certificate numbers are public (as hashes) and guessable, so anyone can see that a number exists and its status | **Accept.** Names and grades stay private; hiding the number would break "one record per number". Reason codes stay coarse. |
| K-2 | The same number can appear in two batches (or a batch and a single record) and both read Valid | **Accept, with a process rule.** The contract can't see inside a batch. Revoking a number revokes every copy, corrections use a new number (reason 2), and the portal refuses duplicates in a file. Production: institutions keep a register of used numbers (their own backups) and check it before publishing. |
| K-3 | The council is trusted to give the right `since` | **Accept.** See section 3: no timelock on an emergency brake. Mitigations: multisig, 180-day cap, public events, re-issuing fixes over-distrust. |
| K-4 | A routine rotation inside a later-reported theft window also distrusts the new key's records | **Accept** (safe direction; re-issue). |
| K-5 | Block timestamps can move by seconds | **Accept** (windows are days long). |
| K-6 | Big QR codes for big batches (1,000–1,123 characters for 10,000 certificates, QR version 27) | **Accept for now**: scannable at ≥ 4 cm. A "v2" link that loads the proof from a static batch file is the first item for the next version. |
| K-7 | The verifier trusts its website and its RPC | **Accept** with mitigations (CSP, host warning, chain-id + contract checks). Production: each institution runs a node; the official domain is printed on the paper. |
| K-8 | The backup file holds every salt and all personal data | **Accept**: needed to rebuild lost QR codes. Keep it offline and encrypted. |
| K-9 | Scanning uses a photo, not a live camera | **Accept** (works on every phone without permissions). |
| K-10 | About 1 MB of JavaScript per page | **Accept** (loads once). |

## 9. Gas and cost (from today's run, optimizer 200 runs)

| Action | Gas | Who pays |
|---|---:|---|
| Deploy the contract | 1,805,252 | council, once |
| Register an institution | 120,164 | council |
| Publish one certificate | 73,873 | institution |
| Publish **10,000** results (one Merkle root) | **95,802** (9.6 per certificate) | institution |
| Revoke a certificate | 51,425 | institution |
| Report a stolen key (window + new key) | 128,584 | council |
| Check a certificate from a 10,000 batch (14-hash proof) | 46,166 | **nobody** (a free read) |

## 10. Before real certificates go on Pramaan

1. An **independent audit** of the contract and the web app (this report is a self-audit).
2. The council as a real **2-of-3 Safe** with hardware wallets, and each institution key on a hardware wallet.
3. A **24-hour timelock on `addIssuer`** so a new "university" is public a day before it can publish.
4. A **monitor** (Day 27) that alerts on every council event, every batch larger than an institution's usual size, and every `CompromiseReported`.
5. Run on a **permissioned EVM network** of the council and institutions (no token: Nepal Rastra Bank treats crypto as illegal), each running its own node, with the app served from an official `.gov.np` / `.edu.np` domain.
6. A legal review against Nepal's **Individual Privacy Act, 2075 (2018)** for the backup files and the QR contents.
7. The "v2" short QR link (K-6), and a public bug bounty.

## 11. Tool output (final run)

```
npx hardhat test          61 passing (13 s)
npm run coverage          Pramaan.sol | 100 % Stmts | 100 % Branch | 100 % Funcs | 100 % Lines
npm run planted-bugs      40 of 40 planted bugs caught
npm run lint              0 problems
npm run slither           . analyzed (10 contracts with 101 detectors), 0 result(s) found
npm audit --omit=dev      found 0 vulnerabilities
```
