// End to end: a year in the life of Himal Protocol, with a crash and a zero-capital liquidation.
const { expect } = require("chai");
const { loadFixture, time } = require("@nomicfoundation/hardhat-network-helpers");
const { E, YEAR, liveSystem } = require("./helpers");

describe("Himal Protocol — the whole system together", function () {
  it("borrowers pay, savers earn, a crash is cleaned up by a keeper with 0 EUSD, every EUSD stays backed", async function () {
    const s = await loadFixture(liveSystem);
    const { engine, eusd, savings, liquidator, pair, weth, alice, keeper, saver, setPrice } = s;
    await s.open(alice, 10, 12_000); // 166%

    // 1. Half a year passes: interest flows to savers.
    await time.increase(YEAR / 2);
    await setPrice(2000);
    await engine.drip();
    await time.increase(12 * 3600);
    await setPrice(2000);
    // Borrowers owe 612,000 EUSD of principal. The only saver (100,000 EUSD) receives ALL the
    // interest on it, so savers earn ~15% while borrowers pay 5%: the savings rate is the fee ×
    // (debt ÷ savings). They can never receive more than borrowers actually paid.
    const earned = (await savings.maxWithdraw(saver.address)) - E(100_000);
    const interest = (await engine.totalDebt()) - E(612_000);
    expect(earned).to.be.gt(E(15_000));
    expect(earned).to.be.lte(interest);
    expect(earned).to.be.gte((interest * 99n) / 100n); // the last 12 h of interest is not dripped yet

    // 2. ETH falls 22%: Alice is under 150%.
    await setPrice(1550);
    expect(await engine.isLiquidatable(alice.address)).to.equal(true);

    // 3. The keeper has NO EUSD. One transaction: flash-mint, liquidate, sell WETH, repay, profit.
    expect(await eusd.balanceOf(keeper.address)).to.equal(0);
    const ratioBefore = await engine.collateralRatio(alice.address);
    const debt = await engine.debtOf(alice.address);
    const repay = debt / 2n;
    await liquidator.connect(keeper).liquidate(alice.address, repay, E(1));
    const profit = await eusd.balanceOf(keeper.address);
    expect(profit).to.be.gt(E(100)); // the 10% bonus minus pool fees and the flash fee
    // Alice's vault is healthier (126% → 142%); a second round could finish the job.
    expect(await engine.collateralRatio(alice.address)).to.be.gt(ratioBefore + E(0.1));
    expect(await engine.badDebt()).to.equal(0);
    expect(await weth.balanceOf(await liquidator.getAddress())).to.equal(0);

    // 4. The flash fee reached the engine and goes to savers on the next drip.
    expect(await eusd.balanceOf(await engine.getAddress())).to.equal((repay * 5n + 9_999n) / 10_000n);
    await engine.drip();
    expect(await eusd.balanceOf(await engine.getAddress())).to.equal(0);

    // 5. The books balance: every EUSD is backed by debt, and every WETH is accounted for.
    expect(await eusd.totalSupply()).to.be.lte((await engine.totalDebt()) + (await engine.badDebt()));
    expect(await weth.balanceOf(await engine.getAddress())).to.equal(await engine.totalCollateral());
    expect(await engine.backing()).to.be.gt(E(1.5));
    expect(await pair.reserve1()).to.be.gt(E(250)); // the pool absorbed the sold WETH
  });
});
