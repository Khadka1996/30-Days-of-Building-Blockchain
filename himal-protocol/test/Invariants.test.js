// The whole protocol under random pressure: borrowers, savers, traders, liquidators (direct and
// flash), flash borrowers, price crashes and pumps, time jumps and donations, in random order.
// After EVERY action, the system-wide invariants below must hold.
const { expect } = require("chai");
const { ethers } = require("hardhat");
const { loadFixture, time } = require("@nomicfoundation/hardhat-network-helpers");
const fc = require("fast-check");
const { E, RUNS, STEPS, ok, liveSystem } = require("./helpers");

async function fuzzFixture() {
  const s = await liveSystem();
  // Three borrowers with spare WETH and spare EUSD (to pay interest), a direct liquidator
  // (the deployer) with a big vault, and a flash borrower that pays fees.
  for (const b of [s.alice, s.bob, s.carol]) {
    await s.open(b, 40, 50_000); // $80,000 for 50,000 EUSD: 160%, a 7% fall makes it liquidatable
    await s.wrap(b, 200);
    await s.savings.connect(b).deposit(E(5_000), b.address);
  }
  await s.open(s.deployer, 5_000, 2_000_000);
  for (const b of [s.alice, s.bob, s.carol]) await s.eusd.transfer(b.address, E(20_000));
  await s.wrap(s.lp, 2_000);
  s.flash = await ethers.deployContract("TestFlashBorrower", [await s.eusd.getAddress()]);
  await s.eusd.transfer(await s.flash.getAddress(), E(50_000));
  return s;
}

const who = fc.integer({ min: 0, max: 2 });
const pct = fc.integer({ min: 1, max: 100 });
const action = fc.oneof(
  { weight: 2, arbitrary: fc.record({ t: fc.constant("deposit"), b: who, eth: fc.integer({ min: 1, max: 30 }) }) },
  { weight: 4, arbitrary: fc.record({ t: fc.constant("mint"), b: who, pct }) },
  { weight: 2, arbitrary: fc.record({ t: fc.constant("greedy"), b: who }) },
  { weight: 3, arbitrary: fc.record({ t: fc.constant("repay"), b: who, pct }) },
  { weight: 1, arbitrary: fc.record({ t: fc.constant("repayAll"), b: who }) },
  { weight: 2, arbitrary: fc.record({ t: fc.constant("withdraw"), b: who, pct }) },
  { weight: 3, arbitrary: fc.record({ t: fc.constant("price"), pct: fc.integer({ min: 55, max: 140 }) }) },
  { weight: 2, arbitrary: fc.record({ t: fc.constant("price"), pct: fc.integer({ min: 60, max: 95 }) }) }, // a fall
  { weight: 3, arbitrary: fc.record({ t: fc.constant("time"), s: fc.integer({ min: 1, max: 3 * 24 * 3600 }) }) },
  { weight: 1, arbitrary: fc.record({ t: fc.constant("drip") }) },
  { weight: 3, arbitrary: fc.record({ t: fc.constant("liquidate"), b: who, full: fc.boolean() }) },
  { weight: 3, arbitrary: fc.record({ t: fc.constant("flashLiquidate"), b: who }) },
  { weight: 3, arbitrary: fc.record({ t: fc.constant("swap"), dir: fc.boolean(), pct: fc.integer({ min: 1, max: 30 }) }) },
  { weight: 2, arbitrary: fc.record({ t: fc.constant("save"), b: who, pct }) },
  { weight: 2, arbitrary: fc.record({ t: fc.constant("unsave"), b: who, pct }) },
  { weight: 1, arbitrary: fc.record({ t: fc.constant("flash"), amt: fc.integer({ min: 1, max: 5_000_000 }) }) },
  { weight: 1, arbitrary: fc.record({ t: fc.constant("donate"), to: fc.integer({ min: 0, max: 2 }), amt: fc.integer({ min: 1, max: 1_000 }) }) },
);

describe("Invariants — the whole protocol", function () {
  this.timeout(0);

  it(`${RUNS} random runs of up to ${STEPS} actions: backed, solvent, savers never lose, k never falls`, async function () {
    const stats = { steps: 0, greedyBlocked: 0, liquidations: 0, flashLiquidations: 0, badDebtEvents: 0 };
    await fc.assert(
      fc.asyncProperty(fc.array(action, { minLength: 1, maxLength: STEPS, size: "max" }), async (actions) => {
        const s = await loadFixture(fuzzFixture);
        const { engine, eusd, weth, savings, pair, liquidator, deployer, keeper, lp } = s;
        const borrowers = [s.alice, s.bob, s.carol];
        const vaultOwners = [...borrowers, s.lp, s.saver, deployer];
        const savers = [...borrowers, s.saver];
        const ENGINE = await engine.getAddress();
        const SAVINGS = await savings.getAddress();
        const PAIR = await pair.getAddress();
        const ONE_SHARE = 10n ** 24n;
        let usd = 2000;
        let sharePrice = await savings.convertToAssets(ONE_SHARE);
        let k = (await pair.reserve0()) * (await pair.reserve1());
        let rate = await engine.rate();
        let badDebt = 0n;

        for (const act of actions) {
          stats.steps++;
          const b = borrowers[act.b ?? 0];
          let touched = null; // a vault its owner just changed: it must be healthy
          if (act.t === "deposit") {
            expect(await ok(engine.connect(b).deposit(E(act.eth))), "deposit always works").to.equal(true);
          } else if (act.t === "mint" || act.t === "greedy") {
            const v = await engine.vaults(b.address);
            const max = (v.collateral * BigInt(usd) * 2n) / 3n; // WETH value in dollars ÷ 1.5
            const debt = await engine.debtOf(b.address);
            const room = max > debt ? max - debt : 0n;
            if (act.t === "mint") {
              const amt = (room * BigInt(act.pct)) / 100n;
              if (amt > 0n && (await ok(engine.connect(b).mint(amt)))) touched = b;
            } else if (room > 0n) {
              expect(await ok(engine.connect(b).mint(room + E(0.01))), "minting past 150%").to.equal(false);
              stats.greedyBlocked++;
            }
          } else if (act.t === "repay") {
            const amt = ((await engine.debtOf(b.address)) * BigInt(act.pct)) / 100n;
            if (amt > 0n) await ok(engine.connect(b).repay(amt)); // may leave dust: refused
          } else if (act.t === "repayAll") {
            if ((await engine.debtOf(b.address)) > 0n && (await ok(engine.connect(b).repayAll()))) {
              expect(await engine.debtOf(b.address), "repayAll clears the debt").to.equal(0n);
            }
          } else if (act.t === "withdraw") {
            const amt = ((await engine.vaults(b.address)).collateral * BigInt(act.pct)) / 100n;
            if (amt > 0n && (await ok(engine.connect(b).withdraw(amt)))) touched = b;
          } else if (act.t === "price") {
            usd = Math.max(50, Math.round((usd * act.pct) / 100));
            await s.setPrice(usd);
          } else if (act.t === "time") {
            await time.increase(act.s);
            await s.setPrice(usd); // keep the price fresh (max age 1 hour)
          } else if (act.t === "drip") {
            expect(await ok(engine.drip()), "drip always works").to.equal(true);
          } else if (act.t === "liquidate") {
            const debt = await engine.debtOf(b.address);
            const amt = act.full ? debt : debt / 2n;
            if (amt > 0n && (await ok(engine.connect(deployer).liquidate(b.address, amt)))) stats.liquidations++;
          } else if (act.t === "flashLiquidate") {
            const amt = (await engine.debtOf(b.address)) / 2n;
            if (amt > 0n) {
              const before = await eusd.balanceOf(keeper.address);
              if (await ok(liquidator.connect(keeper).liquidate(b.address, amt, 0))) {
                stats.flashLiquidations++;
                expect(await eusd.balanceOf(keeper.address), "a flash liquidation never costs the keeper").to.be.gte(before);
              }
            }
          } else if (act.t === "swap") {
            const tokenIn = act.dir ? weth : eusd;
            const r = act.dir ? await pair.reserve1() : await pair.reserve0();
            const bal = await tokenIn.balanceOf(lp.address);
            let amt = (r * BigInt(act.pct)) / 100n;
            if (amt > bal) amt = bal;
            if (amt > 0n) await ok(pair.connect(lp).swapExactIn(await tokenIn.getAddress(), amt, 0, lp.address));
          } else if (act.t === "save") {
            const sv = savers[act.b];
            const amt = ((await eusd.balanceOf(sv.address)) * BigInt(act.pct)) / 100n;
            if (amt > 0n) await ok(savings.connect(sv).deposit(amt, sv.address));
          } else if (act.t === "unsave") {
            const sv = savers[act.b];
            const sh = ((await savings.balanceOf(sv.address)) * BigInt(act.pct)) / 100n;
            if (sh > 0n) {
              const quote = await savings.previewRedeem(sh);
              const before = await eusd.balanceOf(sv.address);
              if (await ok(savings.connect(sv).redeem(sh, sv.address, sv.address))) {
                expect((await eusd.balanceOf(sv.address)) - before, "redeem pays at least its quote").to.be.gte(quote);
              }
            }
          } else if (act.t === "flash") {
            await ok(s.flash.borrow(E(act.amt)));
          } else if (act.t === "donate") {
            const to = [ENGINE, SAVINGS, PAIR][act.to];
            await ok(eusd.connect(deployer).transfer(to, E(act.amt)));
          }

          // ---------------- invariants ----------------
          const tag = act.t;
          // I1: every WETH the engine holds is someone's collateral, and the books add up.
          let coll = 0n;
          let norm = 0n;
          let debts = 0n;
          for (const p of vaultOwners) {
            const v = await engine.vaults(p.address);
            coll += v.collateral;
            norm += v.normDebt;
            const d = await engine.debtOf(p.address);
            debts += d;
            // I8: no vault is ever left with a dust debt (0, or at least 100 EUSD).
            expect(d === 0n || d >= E(100), `${tag}: no dust debt`).to.equal(true);
          }
          expect(await weth.balanceOf(ENGINE), `${tag}: WETH held == collateral`).to.equal(await engine.totalCollateral());
          expect(coll, `${tag}: collateral adds up`).to.equal(await engine.totalCollateral());
          expect(norm, `${tag}: debt adds up`).to.equal(await engine.totalNormDebt());
          // I2: EVERY EUSD IS BACKED. Supply ≤ debt owed + bad debt shown openly; and the gap is
          // only rounding dust (so fees are not lost either).
          const supply = await eusd.totalSupply();
          const bd = await engine.badDebt();
          const owed = (await engine.totalDebt()) + bd;
          expect(supply, `${tag}: EUSD supply <= debt + bad debt`).to.be.lte(owed);
          // Interest since the last drip is owed but not minted to savers yet; beyond that, only dust.
          const tn = await engine.totalNormDebt();
          const RAY = 10n ** 27n;
          const undripped = (tn * (await engine.currentRate())) / RAY - (tn * (await engine.rate())) / RAY;
          expect(owed - supply, `${tag}: no fees lost, only rounding dust`).to.be.lte(undripped + 10n ** 6n);
          expect(debts, `${tag}: per-vault debts cover the total`).to.be.gte(await engine.totalDebt());
          // I3: a vault its owner just changed is at 150% or more.
          if (touched) {
            const ratio = await engine.collateralRatio(touched.address);
            expect(ratio, `${tag}: vault healthy after its owner's action`).to.be.gte(E(1.5));
          }
          // I4: the interest index only goes up; bad debt only goes up through liquidation.
          const r = await engine.rate();
          expect(r, `${tag}: rate never falls`).to.be.gte(rate);
          rate = r;
          if (bd > badDebt) {
            expect(["liquidate", "flashLiquidate"], `${tag}: bad debt only from liquidation`).to.include(tag);
            stats.badDebtEvents++;
          }
          badDebt = bd;
          // I5: savers are solvent and NEVER lose: the sEUSD share price never falls.
          expect(await eusd.balanceOf(SAVINGS), `${tag}: savings holds its books`).to.be.gte(await savings.booked());
          let claims = 0n;
          for (const sv of savers) claims += await savings.maxWithdraw(sv.address);
          expect(claims, `${tag}: savers' claims covered`).to.be.lte(await savings.totalAssets());
          const sp = await savings.convertToAssets(ONE_SHARE);
          expect(sp, `${tag}: sEUSD share price never falls`).to.be.gte(sharePrice);
          sharePrice = sp;
          // I6: the pool holds its reserves and k never falls (no one removes liquidity here).
          expect(await eusd.balanceOf(PAIR), `${tag}: pool EUSD`).to.be.gte(await pair.reserve0());
          expect(await weth.balanceOf(PAIR), `${tag}: pool WETH`).to.be.gte(await pair.reserve1());
          const kNow = (await pair.reserve0()) * (await pair.reserve1());
          expect(kNow, `${tag}: k never falls`).to.be.gte(k);
          k = kNow;
          // I7: the liquidator contract never keeps anything between transactions.
          expect(await weth.balanceOf(await liquidator.getAddress()), `${tag}: liquidator holds no WETH`).to.equal(0n);
        }
      }),
      { numRuns: RUNS, seed: process.env.FUZZ_SEED ? Number(process.env.FUZZ_SEED) : undefined },
    );
    console.log(
      `      ${stats.steps} random actions, ${stats.greedyBlocked} over-limit mints blocked, ${stats.liquidations} direct + ${stats.flashLiquidations} flash liquidations, ${stats.badDebtEvents} bad-debt write-offs, 0 invariant breaks`,
    );
  });
});
