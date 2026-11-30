// CdpEngine: vaults, stability fees, liquidations, bad debt, the guardian brake and its limits.
const { expect } = require("chai");
const { ethers } = require("hardhat");
const { loadFixture, time } = require("@nomicfoundation/hardhat-network-helpers");
const { E, RAY, YEAR, FEE_0, FEE_5, FEE_20, FEE_25, deploySystem } = require("./helpers");

const fixture = () => deploySystem();
const fee0 = () => deploySystem({ fee: FEE_0 });
const fee20 = () => deploySystem({ fee: FEE_20 });
const smallCeiling = () => deploySystem({ ceiling: E(10_000) });
const near = (a, b, tol) => expect(a > b ? a - b : b - a).to.be.lte(tol);

describe("CdpEngine — vaults", function () {
  it("deploys with the right wiring and no way to change the oracle or the token", async function () {
    const { engine, eusd, oracle, weth, timelock, guardian, savings } = await loadFixture(fixture);
    expect(await engine.oracle()).to.equal(await oracle.getAddress());
    expect(await engine.weth()).to.equal(await weth.getAddress());
    expect(await engine.governance()).to.equal(await timelock.getAddress());
    expect(await engine.guardian()).to.equal(guardian.address);
    expect(await engine.savings()).to.equal(await savings.getAddress());
    expect(await eusd.engine()).to.equal(await engine.getAddress());
    expect(await engine.stabilityFee()).to.equal(FEE_5);
    expect(engine.interface.getFunction("setOracle")).to.equal(null);
  });

  it("locks WETH, mints EUSD up to 150%, and refuses 1 wei more", async function () {
    // 0% fee, so the numbers are exact (with a fee, even 1 second of interest tips it under 150%).
    const { engine, eusd, alice, wrap } = await loadFixture(fee0);
    await wrap(alice, 3); // $6,000 of WETH → at most $4,000 of EUSD
    await engine.connect(alice).deposit(E(3));
    await engine.connect(alice).mint(E(4_000));
    expect(await eusd.balanceOf(alice.address)).to.equal(E(4_000));
    expect(await engine.collateralRatio(alice.address)).to.equal(E(1.5));
    await expect(engine.connect(alice).mint(1n)).to.be.revertedWithCustomError(engine, "Unhealthy");
  });

  it("refuses zero amounts, dust debt and minting past the debt ceiling", async function () {
    const { engine, alice, bob, wrap } = await loadFixture(smallCeiling);
    await wrap(alice, 100);
    await engine.connect(alice).deposit(E(100));
    await expect(engine.connect(alice).deposit(0)).to.be.revertedWithCustomError(engine, "ZeroAmount");
    await expect(engine.connect(alice).mint(0)).to.be.revertedWithCustomError(engine, "ZeroAmount");
    await expect(engine.connect(alice).mint(E(99))).to.be.revertedWithCustomError(engine, "DustDebt");
    await engine.connect(alice).mint(E(9_000));
    await wrap(bob, 100);
    await engine.connect(bob).deposit(E(100));
    await expect(engine.connect(bob).mint(E(1_001))).to.be.revertedWithCustomError(engine, "CeilingReached");
    await engine.connect(bob).mint(E(999)); // interest since alice minted uses up a tiny bit of the room
  });

  it("withdraws freely with no debt, only down to 150% with debt", async function () {
    const { engine, weth, alice, wrap } = await loadFixture(fee0);
    await wrap(alice, 10);
    await engine.connect(alice).deposit(E(10));
    await engine.connect(alice).withdraw(E(4));
    expect(await weth.balanceOf(alice.address)).to.equal(E(4));
    await engine.connect(alice).mint(E(4_000)); // 6 ETH = $12,000 → 300%
    await engine.connect(alice).withdraw(E(3)); // 3 ETH = $6,000 → 150%
    await expect(engine.connect(alice).withdraw(1n)).to.be.revertedWithCustomError(engine, "Unhealthy");
    await expect(engine.connect(alice).withdraw(E(100))).to.be.revertedWithCustomError(engine, "NotEnough");
  });

  it("repays part of the debt but never leaves dust, and repayAll clears it to the last wei", async function () {
    const { engine, eusd, alice, bob, open } = await loadFixture(fixture);
    await open(alice, 10, 5_000);
    await open(bob, 10, 1_000); // bob gives alice EUSD to cover the interest
    await eusd.connect(bob).transfer(alice.address, E(500));
    await engine.connect(alice).repay(E(1_000));
    await expect(engine.connect(alice).repay(E(3_950))).to.be.revertedWithCustomError(engine, "DustDebt");
    await expect(engine.connect(alice).repay(E(10_000))).to.be.revertedWithCustomError(engine, "NotEnough");
    await time.increase(30 * 24 * 3600);
    await engine.connect(alice).repayAll();
    expect(await engine.debtOf(alice.address)).to.equal(0);
    expect((await engine.vaults(alice.address)).normDebt).to.equal(0);
    // Paid back 5,000 + about one month of 5% interest (~ 16 EUSD) + the first second's interest.
    near(await eusd.balanceOf(alice.address), E(5_500) - E(5_000) - E(16.2), E(0.2));
  });

  it("refuses minting until the savings vault is connected, and connects it only once", async function () {
    const [deployer, gov, guard] = await ethers.getSigners();
    const s = await deploySystem();
    const engine2 = await ethers.deployContract("CdpEngine", [
      await s.weth.getAddress(), await s.oracle.getAddress(), gov.address, guard.address, FEE_5, E(1_000_000),
    ]);
    await s.weth.deposit({ value: E(10) });
    await s.weth.approve(await engine2.getAddress(), E(10));
    await engine2.deposit(E(10));
    await expect(engine2.mint(E(1_000))).to.be.revertedWithCustomError(engine2, "NotConnected");
    // Wrong vaults are refused: one for another token, one pointing at another engine.
    await expect(engine2.connectSavings(await s.savings.getAddress())).to.be.revertedWithCustomError(engine2, "BadSavings");
    const e2usd = await engine2.eusd();
    const good = await ethers.deployContract("SavingsVault", [e2usd, await engine2.getAddress()]);
    await expect(engine2.connect(gov).connectSavings(await good.getAddress())).to.be.revertedWithCustomError(engine2, "NotDeployer");
    await engine2.connect(deployer).connectSavings(await good.getAddress());
    await expect(engine2.connectSavings(await good.getAddress())).to.be.revertedWithCustomError(engine2, "AlreadyConnected");
    await engine2.mint(E(1_000));
  });

  it("only the engine can mint or burn EUSD", async function () {
    const { eusd, alice, open } = await loadFixture(fixture);
    await open(alice, 10, 1_000);
    await expect(eusd.connect(alice).mint(alice.address, 1n)).to.be.revertedWithCustomError(eusd, "OnlyEngine");
    await expect(eusd.connect(alice).burn(alice.address, 1n)).to.be.revertedWithCustomError(eusd, "OnlyEngine");
  });

  it("rejects bad constructor settings", async function () {
    const s = await loadFixture(fixture);
    const F = await ethers.getContractFactory("CdpEngine");
    const w = await s.weth.getAddress();
    const o = await s.oracle.getAddress();
    const g = s.guardian.address;
    await expect(F.deploy(ethers.ZeroAddress, o, g, g, FEE_5, E(1))).to.be.revertedWithCustomError(F, "ZeroAddress");
    await expect(F.deploy(w, o, ethers.ZeroAddress, g, FEE_5, E(1))).to.be.revertedWithCustomError(F, "ZeroAddress");
    await expect(F.deploy(w, o, g, g, FEE_25, E(1))).to.be.revertedWithCustomError(F, "FeeOutOfRange");
    await expect(F.deploy(w, o, g, g, RAY - 1n, E(1))).to.be.revertedWithCustomError(F, "FeeOutOfRange");
    await expect(F.deploy(w, o, g, g, FEE_5, 0)).to.be.revertedWithCustomError(F, "CeilingOutOfRange");
    await expect(F.deploy(w, o, g, g, FEE_5, E(100_000_001))).to.be.revertedWithCustomError(F, "CeilingOutOfRange");
  });
});

describe("CdpEngine — stability fee → savings", function () {
  it("5% a year: 10,000 EUSD of debt grows to 10,500 and savers receive the 500", async function () {
    const { engine, eusd, savings, alice, saver, open } = await loadFixture(fixture);
    await open(saver, 10, 1_000);
    await savings.connect(saver).deposit(E(1_000), saver.address);
    await open(alice, 20, 10_000);
    await time.increase(YEAR);
    near(await engine.debtOf(alice.address), E(10_500), E(0.01));
    await engine.drip();
    await time.increase(12 * 3600); // the fees unlock over 12 hours
    // The saver owned all of sEUSD, so the whole year of fees (on 11,000 of debt) is theirs.
    near(await savings.totalAssets(), E(1_000) + E(550), E(0.02));
    // Every EUSD is backed by debt: supply ≤ debt.
    expect(await eusd.totalSupply()).to.be.lte(await engine.totalDebt());
  });

  it("charges nothing with a 0% fee", async function () {
    const { engine, alice, open } = await loadFixture(fee0);
    await open(alice, 20, 10_000);
    await time.increase(YEAR);
    expect(await engine.debtOf(alice.address)).to.equal(E(10_000));
  });

  it("the index uses compound interest: 20% for 2 years is 1.44×", async function () {
    const { engine, alice, open } = await loadFixture(fee20);
    await open(alice, 20, 10_000);
    await time.increase(2 * YEAR);
    near(await engine.debtOf(alice.address), E(14_400), E(0.05));
  });

  it("interest can push a vault under 150% and make it liquidatable", async function () {
    const { engine, alice, open, setPrice } = await loadFixture(fee20);
    await open(alice, 3, 3_999); // just above 150%
    expect(await engine.isLiquidatable(alice.address)).to.equal(false);
    await time.increase(24 * 3600); // one day of 20% interest: about +2 EUSD of debt
    await setPrice(2000);
    expect(await engine.isLiquidatable(alice.address)).to.equal(true);
  });

  it("flash-mint fees (0.05%) also go to savers", async function () {
    const { engine, eusd, savings, saver, alice, open } = await loadFixture(fixture);
    await open(saver, 10, 1_000);
    await savings.connect(saver).deposit(E(1_000), saver.address);
    const borrower = await ethers.deployContract("TestFlashBorrower", [await eusd.getAddress()]);
    await open(alice, 10, 1_000);
    await eusd.connect(alice).transfer(await borrower.getAddress(), E(500)); // to pay the fee
    expect(await eusd.flashFee(await eusd.getAddress(), E(1_000_000))).to.equal(E(500));
    const supply = await eusd.totalSupply();
    await borrower.borrow(E(1_000_000));
    expect(await eusd.totalSupply()).to.equal(supply); // the loan is minted and burned in one tx
    expect(await eusd.balanceOf(await engine.getAddress())).to.equal(E(500));
    await engine.drip();
    expect(await eusd.balanceOf(await engine.getAddress())).to.equal(0);
    await time.increase(12 * 3600);
    near(await savings.totalAssets(), E(1_500), E(0.01));
    await expect(borrower.borrow(E(10_000_001))).to.be.revertedWithCustomError(eusd, "ERC3156ExceededMaxLoan");
  });
});

describe("CdpEngine — liquidation", function () {
  async function crashed() {
    const s = await deploySystem({ fee: FEE_0 });
    await s.open(s.alice, 10, 12_000); // $20,000 of WETH, 166%
    await s.open(s.keeper, 100, 50_000); // a liquidator with EUSD
    return s;
  }

  it("a partial liquidation never leaves a dust debt; small vaults can be closed in one go (F-02)", async function () {
    const { engine, keeper, bob, open, setPrice } = await loadFixture(crashed);
    await open(bob, 0.2, 150); // a small vault: 150 EUSD
    await setPrice(1500); // $300 for 150: 200%... make it unsafe:
    await setPrice(1300); // $260 for 150: 173%
    await setPrice(1050); // $210 for 150: 140%: liquidatable, normal zone
    // Half (75) would leave 75 EUSD: below the 100 minimum and not worth anyone's gas to liquidate.
    await expect(engine.connect(keeper).liquidate(bob.address, E(75))).to.be.revertedWithCustomError(engine, "DustDebt");
    // Because half would leave dust, the whole vault can be closed at once.
    await engine.connect(keeper).liquidate(bob.address, E(150));
    expect(await engine.debtOf(bob.address)).to.equal(0);
    expect(await engine.badDebt()).to.equal(0);
  });

  it("cannot liquidate a healthy vault", async function () {
    const { engine, keeper, alice } = await loadFixture(crashed);
    await expect(engine.connect(keeper).liquidate(alice.address, E(1))).to.be.revertedWithCustomError(engine, "StillHealthy");
  });

  it("normal zone (110–150%): repay at most half, receive that value + 10% in WETH", async function () {
    const { engine, weth, keeper, alice, setPrice } = await loadFixture(crashed);
    await setPrice(1500); // $15,000 / 12,000 = 125%
    await expect(engine.connect(keeper).liquidate(alice.address, E(6_001))).to.be.revertedWithCustomError(engine, "RepayTooLarge");
    const before = await weth.balanceOf(keeper.address);
    await engine.connect(keeper).liquidate(alice.address, E(6_000));
    expect((await weth.balanceOf(keeper.address)) - before).to.equal(E(4.4)); // $6,600 at $1,500
    expect(await engine.debtOf(alice.address)).to.equal(E(6_000));
    expect((await engine.vaults(alice.address)).collateral).to.equal(E(5.6));
    expect(await engine.badDebt()).to.equal(0);
  });

  it("closing zone (<110%): all or nothing; what WETH cannot cover becomes visible bad debt", async function () {
    const { engine, eusd, keeper, alice, setPrice } = await loadFixture(crashed);
    await setPrice(1000); // $10,000 of WETH for 12,000 of debt: 83%
    const needed = (E(10_000) * 10n ** 18n + E(1.1) - 1n) / E(1.1); // value ÷ 1.1, rounded up
    await expect(engine.connect(keeper).liquidate(alice.address, needed - 1n)).to.be.revertedWithCustomError(engine, "RepayTooSmall");
    await engine.connect(keeper).liquidate(alice.address, needed);
    expect((await engine.vaults(alice.address)).collateral).to.equal(0);
    expect(await engine.debtOf(alice.address)).to.equal(0);
    expect(await engine.badDebt()).to.equal(E(12_000) - needed);
    // EUSD supply = debt still owed + bad debt: nothing hidden.
    expect(await eusd.totalSupply()).to.equal((await engine.totalDebt()) + (await engine.badDebt()));
    // Anyone can burn EUSD to cover it.
    const bad = await engine.badDebt();
    await expect(engine.connect(keeper).coverBadDebt(bad + 1n)).to.be.revertedWithCustomError(engine, "NotEnough");
    await engine.connect(keeper).coverBadDebt(bad);
    expect(await engine.badDebt()).to.equal(0);
    expect(await eusd.totalSupply()).to.equal(await engine.totalDebt());
  });

  it("closing zone with enough WETH: the whole debt is repaid, the bonus shrinks", async function () {
    const { engine, weth, keeper, alice, setPrice } = await loadFixture(crashed);
    await setPrice(1250); // $12,500 for 12,000: 104%
    await expect(engine.connect(keeper).liquidate(alice.address, E(11_000))).to.be.revertedWithCustomError(engine, "RepayTooSmall");
    await engine.connect(keeper).liquidate(alice.address, E(12_000));
    expect(await weth.balanceOf(keeper.address)).to.equal(E(10));
    expect(await engine.badDebt()).to.equal(0);
  });

  it("a broken price stops minting and liquidations, but repay and deposit still work", async function () {
    const { engine, oracle, keeper, alice, setPrice, feed, wrap } = await loadFixture(crashed);
    await wrap(alice, 1);
    await time.increase(3601); // the price is now stale
    await expect(engine.connect(alice).mint(E(100))).to.be.revertedWithCustomError(oracle, "StalePrice");
    await expect(engine.connect(keeper).liquidate(alice.address, E(1))).to.be.reverted;
    await engine.connect(alice).repay(E(1_000));
    await engine.connect(alice).deposit(E(0.5));
    await feed.setPrice(1n); // clamped to the band floor: a lying feed
    await expect(engine.connect(alice).withdraw(E(1))).to.be.revertedWithCustomError(oracle, "PriceOutOfBounds");
    await setPrice(2000);
    await engine.connect(alice).withdraw(E(1));
  });
});

describe("CdpEngine — guardian and governance powers", function () {
  it("the guardian can pause minting at once, but cannot unpause or change anything", async function () {
    const { engine, guardian, alice, open, wrap } = await loadFixture(fixture);
    await open(alice, 10, 5_000);
    await wrap(alice, 1);
    await expect(engine.connect(alice).pauseMinting()).to.be.revertedWithCustomError(engine, "NotGuardian");
    await engine.connect(guardian).pauseMinting();
    await expect(engine.connect(alice).mint(E(100))).to.be.revertedWithCustomError(engine, "MintingPaused");
    // Everything that makes the system safer still works while paused.
    await engine.connect(alice).repay(E(1_000));
    await engine.connect(alice).deposit(E(1));
    await engine.connect(alice).withdraw(E(1));
    await expect(engine.connect(guardian).unpauseMinting()).to.be.revertedWithCustomError(engine, "NotGovernance");
    await expect(engine.connect(guardian).setStabilityFee(FEE_20)).to.be.revertedWithCustomError(engine, "NotGovernance");
    await expect(engine.connect(guardian).setDebtCeiling(E(1))).to.be.revertedWithCustomError(engine, "NotGovernance");
  });

  it("governance can only set the fee and the ceiling inside the hard limits", async function () {
    const { engine, timelock, alice, open } = await loadFixture(fixture);
    await open(alice, 20, 10_000);
    const tl = await ethers.getImpersonatedSigner(await timelock.getAddress());
    await ethers.provider.send("hardhat_setBalance", [await timelock.getAddress(), "0xDE0B6B3A7640000"]);
    await expect(engine.connect(tl).setStabilityFee(FEE_25)).to.be.revertedWithCustomError(engine, "FeeOutOfRange");
    await expect(engine.connect(tl).setDebtCeiling(E(100_000_001))).to.be.revertedWithCustomError(engine, "CeilingOutOfRange");
    // A fee change charges the OLD fee up to now, and the new one after.
    await time.increase(YEAR / 2);
    await engine.connect(tl).setStabilityFee(FEE_20);
    const half = await engine.debtOf(alice.address);
    near(half, E(10_000 * Math.sqrt(1.05)), E(0.05));
    await time.increase(YEAR / 2);
    near(await engine.debtOf(alice.address), (half * 1095445n) / 1000000n, E(0.1)); // × √1.2
    await engine.connect(tl).pauseMinting();
    await engine.connect(tl).unpauseMinting();
    expect(await engine.mintPaused()).to.equal(false);
  });
});
