# Pramaan — demo walkthrough

A 5-minute demo you can give to a teacher, an employer or a recruiter. All students and certificates are **fictional**.

There are three parts: the contract story in the terminal (1 minute), the web app on your laptop (3 minutes), and the same app live on the Sepolia test network (deployed from your own laptop).

---

## Part A — the contract story (1 minute)

```bash
cd capstone
npm install
npm run demo
```

What to say while it runs, and what you will see (real output from the Day 30 run):

| Step | Say | You see |
|---|---|---|
| 1 | "A council of the Ministry, UGC and one board registers the institutions." | `institutions 3 (gas to add one: 120,164)` |
| 2 | "NEB publishes a whole exam result, **10,000 students, in one transaction**." | `gas for the whole batch 95,802 → 9.6 gas per certificate` |
| 3 | "TU publishes one degree on its own." | `gas for one certificate 73,873` |
| 4 | "An employer in Doha checks certificates. Reading is free." | real result → **Valid** · grade changed → **Unknown** · made-up → **Unknown** · NEB's result copied by KU → **Unknown** |
| 5 | "TU finds a degree was bought and withdraws it." | **Revoked (fraud)** |
| 6 | "Now the worst case: NEB's key is stolen." | before the report the thief's fake reads **Valid** and a real result he "revoked" reads **Revoked**; three days later the council reports the theft → the fake is **Distrusted**, the real result is **Valid** again, the stolen key is refused, NEB's new key works |

The key sentence: *"A stolen key can do damage only until it is reported, and the report undoes it: the thief's fakes stop counting and his cancellations are ignored."*

## Part B — the web app (3 minutes)

```bash
npm run app        # local chain + contract + web app at http://127.0.0.1:4029 (Ctrl+C to stop)
```

1. **Portal** (`/portal.html`): click **Use local test wallet** → the page shows *National Examinations Board* (read from the chain, not typed).
2. **Upload** `app/sample/see-2081-sample.csv` (6 fictional students, one with a Devanagari name). Every row is checked in the browser.
3. **Download the backup** (the salts). The Publish button stays locked until you do.
4. **Publish**: one transaction for the whole file (95,790 gas for 6 results). Click twice: still one transaction.
5. **Download the pack**: one `verifyLink` per student, ready to print as a QR code.
6. **Verifier** (`/verify.html`, best on a phone): open a link → **VALID**, with the institution's on-chain name and the details to compare with the paper.
7. Change one character of the grade in the link → **NOT FOUND**, and the fake grade is **not** shown.
8. In the portal, **revoke** that student with reason *fraud* → the verifier now says **REVOKED (fraud)**.

| Verifier (phone) | Institution portal |
|---|---|
| ![VALID](app/docs/verify-valid.png) | ![Portal after publishing](app/docs/portal.png) |

Point out: *"Open the browser's network tab. The student's name and the salt never leave the page: the certificate rides in the link's `#` part, which browsers never send to a server."*

## Part C — live on the Sepolia test network

The automated daily runs can't reach public networks, so this part is done **from my own laptop** with a **test-only wallet** (free faucet ETH, no real money). Every step was dry-run on a local Hardhat node on Day 30: deploy 1,805,252 gas, register an institution 120,164 gas.

```bash
cp .env.example .env                 # fill in SEPOLIA_RPC_URL, DEPLOYER_PRIVATE_KEY (test wallet), ETHERSCAN_API_KEY,
                                     # COUNCIL_ADDRESS, APP_RPC_URL, SITE_URL. Never commit .env.
npm test                             # 61 tests must pass first
npm run deploy:sepolia               # writes deployments/sepolia.json and app/public/config.json
npx hardhat verify --network sepolia <PRAMAAN_ADDRESS> <COUNCIL_ADDRESS>
ACTION=add-issuer ISSUER_KEY=0x… ISSUER_NAME="National Examinations Board" npm run council -- --network sepolia
npm run build:app                    # then upload app/public/ to any static host (GitHub Pages, Netlify, Vercel)
```

Then repeat Part B on the hosted site with MetaMask on Sepolia. Full steps, the security headers and a safety checklist: [DEPLOY.md](DEPLOY.md).

When it is live, fill in this table so anyone can check it:

| | |
|---|---|
| Contract on Sepolia | `0x…` (Etherscan link, verified source) |
| Council | `0x…` (Safe 2-of-3, or the test wallet for a demo) |
| Web app | `https://…/verify.html` |
| Demo batch | batch #1, 6 fictional students (`app/sample/see-2081-sample.csv`) |

## Questions people ask

- **"Why not a normal database?"** No single office has to be trusted or kept online; an insider can't quietly edit an old record; an embassy abroad reads the same answer as an office in Kathmandu.
- **"Is this crypto?"** No token, no payments. Nepal Rastra Bank treats crypto as illegal, so Pramaan is meant for a permissioned EVM network run by the council and the institutions.
- **"What if the QR is lost?"** The institution rebuilds the pack from its backup file; the page checks it against the batch on-chain first.
- **"What did the audit find?"** 7 issues over three days, all fixed with a test: [AUDIT.md](AUDIT.md).
