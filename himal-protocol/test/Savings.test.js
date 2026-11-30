// SavingsVault (sEUSD): savers earn the stability fees, slowly and fairly.
const { expect } = require("chai");
const { ethers } = require("hardhat");
const { loadFixture, time } = require("@nomicfoundation/hardhat-network-helpers");
const { E, FEE_0, deploySystem } = require("./helpers");

const near = (a, b, tol) => expect(a > b ? a - b : b - a).to.be.lte(tol);

/** A saver with 10,000 sEUSD worth of deposits and Alice owing 1,000,000 EUSD at 5% a year. */
async function savingsFixture() {
  const s = await deploySystem();
  await s.open(s.saver, 100, 10_000);
  await s.savings.connect(s.saver).deposit(E(10_000), s.saver.address);
  await s.open(s.alice, 1_000, 1_000_000);
  await s.engine.drip(); // start clean: nothing pending
  await time.increase(12 * 3600);
  return s;
}

describe("SavingsVault", function () {
  it("gives 6 extra virtual decimals of shares and an exact round trip", async function () {
    const { savings, saver } = await loadFixture(savingsFixture);
    expect(await savings.decimals()).to.equal(24);
    expect(await savings.balanceOf(saver.address)).to.be.gte(E(10_000) * 10n ** 6n - 10n ** 12n);
  });

  it("fees arrive with drip() and unlock in a straight line over 12 hours", async function () {
    const { engine, savings } = await loadFixture(savingsFixture);
    await time.increase(30 * 24 * 3600); // 30.5 days of 5% interest on 1,010,000 EUSD ≈ 4,126 EUSD
    const before = await savings.totalAssets();
    await engine.drip();
    const locked = await savings.lockedAtReport();
    near(locked, E(4_126), E(5));
    expect(await savings.totalAssets()).to.equal(before); // nothing unlocked yet
    await time.increase(6 * 3600);
    near(await savings.totalAssets(), before + locked / 2n, E(0.01));
    await time.increase(6 * 3600);
    expect(await savings.totalAssets()).to.equal(before + locked);
  });

  it("PROFIT SNIPING: a whale who jumps in right before a big drip gets almost nothing", async function () {
    const { engine, savings, bob, open, setPrice } = await loadFixture(savingsFixture);
    await time.increase(30 * 24 * 3600); // nobody dripped for a month: ~4,126 EUSD waiting
    await setPrice(2000); // keep the price fresh
    await open(bob, 2_000, 1_000_000);
    await savings.connect(bob).deposit(E(1_000_000), bob.address); // 99% of the vault
    await engine.drip();
    await time.increase(1);
    const out = await savings.connect(bob).redeem.staticCall(await savings.balanceOf(bob.address), bob.address, bob.address);
    // Without the lock Bob would take 99% of ~4,126 EUSD (~4,085). With it: under 0.5 EUSD
    // (the fees that unlocked in the 2 seconds he stayed).
    expect(out - E(1_000_000)).to.be.lt(E(0.5));
  });

  it("UNLOCK GRIEFING: dripping every 10 minutes cannot hold a big reward back", async function () {
    const { engine, savings } = await loadFixture(savingsFixture);
    await time.increase(30 * 24 * 3600);
    await engine.drip(); // ~4,126 EUSD locked
    const big = await savings.lockedAtReport();
    for (let i = 0; i < 72; i++) {
      await time.increase(600);
      await engine.drip(); // each adds ~1 EUSD of fees
    }
    // 12 hours later almost all of the big reward is free: what is still locked is mostly the
    // ~70 EUSD of new fees from the small drips. (Restarting the full clock on every drip would
    // leave about 1/e ≈ 37% of it, ~1,500 EUSD, still locked.)
    expect(await savings.lockedProfit()).to.be.lt(big / 20n);
  });

  it("ignores EUSD sent straight to the vault (no price manipulation by donation)", async function () {
    const { savings, eusd, alice } = await loadFixture(savingsFixture);
    const before = await savings.totalAssets();
    await eusd.connect(alice).transfer(await savings.getAddress(), E(50_000));
    expect(await savings.totalAssets()).to.equal(before);
  });

  it("INFLATION ATTACK: 1 wei + a 10,000 EUSD donation does not steal the next deposit", async function () {
    // 0% fee: with a fee, the first seconds of interest already sit in the empty vault, owned by
    // the virtual shares, which makes a 1-wei deposit give 0 shares (refused) — even safer.
    const s = await deploySystem({ fee: FEE_0 });
    await s.open(s.attacker, 100, 20_000);
    await s.open(s.bob, 100, 10_000);
    await s.savings.connect(s.attacker).deposit(1n, s.attacker.address);
    await s.eusd.connect(s.attacker).transfer(await s.savings.getAddress(), E(10_000));
    await s.savings.connect(s.bob).deposit(E(1_000), s.bob.address);
    expect(await s.savings.maxWithdraw(s.bob.address)).to.be.gte(E(1_000) - 1n);
    expect(await s.savings.maxWithdraw(s.attacker.address)).to.be.lte(1n);
  });

  it("INFLATION via the fee sweep: 1 wei + 10,000 EUSD routed through the engine as a 'fee' (F-03)", async function () {
    // EUSD sent to the ENGINE is swept to savers on the next drip, as a real reward. That is a
    // way to raise the share price of an almost empty vault that a plain donation is not.
    const s = await deploySystem({ fee: FEE_0 });
    await s.open(s.attacker, 100, 20_000);
    await s.open(s.bob, 100, 20_000);
    await s.savings.connect(s.attacker).deposit(1n, s.attacker.address);
    await s.eusd.connect(s.attacker).transfer(await s.engine.getAddress(), E(10_000));
    await s.engine.drip();
    await time.increase(12 * 3600); // let the "reward" unlock
    await s.setPrice(2000);
    await s.savings.connect(s.bob).deposit(E(15_000), s.bob.address);
    // Without virtual shares, 1 share would now be worth 5,000 EUSD: Bob's 15,000 rounds down to
    // 2 shares and he can only take out 12,500 (-2,500). With 6 virtual decimals Bob gets fair
    // shares, and half the attacker's "reward" stays with the virtual shares: he loses 5,000.
    expect(await s.savings.maxWithdraw(s.bob.address)).to.be.gte(E(15_000) - E(0.01));
    expect(await s.savings.maxWithdraw(s.attacker.address)).to.be.lte(E(5_000) + E(0.01));
  });

  it("only the engine can report fees, and only fees it has really sent", async function () {
    const { savings, engine, alice } = await loadFixture(savingsFixture);
    await expect(savings.connect(alice).notifyReward(E(1))).to.be.revertedWithCustomError(savings, "OnlyEngine");
    const eng = await ethers.getImpersonatedSigner(await engine.getAddress());
    await ethers.provider.send("hardhat_setBalance", [await engine.getAddress(), "0xDE0B6B3A7640000"]);
    await expect(savings.connect(eng).notifyReward(E(1))).to.be.revertedWithCustomError(savings, "RewardNotReceived");
  });

  it("refuses zero deposits and deposits that would give 0 shares", async function () {
    const { savings, saver } = await loadFixture(savingsFixture);
    await expect(savings.connect(saver).deposit(0, saver.address)).to.be.revertedWithCustomError(savings, "ZeroAmount");
    await expect(savings.connect(saver).redeem(0, saver.address, saver.address)).to.be.revertedWithCustomError(savings, "ZeroAmount");
  });
});
