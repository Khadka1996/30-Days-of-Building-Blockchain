// HimalPair: the EUSD/WETH pool.
const { expect } = require("chai");
const { ethers } = require("hardhat");
const { loadFixture } = require("@nomicfoundation/hardhat-network-helpers");
const { E, liveSystem } = require("./helpers");

const DEAD = "0x000000000000000000000000000000000000dEaD";

describe("HimalPair (EUSD/WETH)", function () {
  it("locks the first 1,000 LP shares forever", async function () {
    const { pair, lp } = await loadFixture(liveSystem);
    expect(await pair.balanceOf(DEAD)).to.equal(1000n);
    const root = BigInt(Math.floor(Math.sqrt(500_000 * 250))) * 10n ** 18n; // √(500,000 × 250) ≈ 11,180
    expect(await pair.totalSupply()).to.be.closeTo(root, E(1));
    expect(await pair.balanceOf(lp.address)).to.equal((await pair.totalSupply()) - 1000n);
    expect(await pair.reserve0()).to.equal(E(500_000));
    expect(await pair.reserve1()).to.equal(E(250));
  });

  it("swaps at x × y = k with a 0.3% fee that stays in the pool", async function () {
    const { pair, weth, eusd, bob, wrap } = await loadFixture(liveSystem);
    await wrap(bob, 10);
    const r0 = await pair.reserve0();
    const r1 = await pair.reserve1();
    const k = r0 * r1;
    const expected = (E(10) * 9970n * r0) / (r1 * 10000n + E(10) * 9970n);
    expect(await pair.quote(await weth.getAddress(), E(10))).to.equal(expected);
    await pair.connect(bob).swapExactIn(await weth.getAddress(), E(10), expected, bob.address);
    expect(await eusd.balanceOf(bob.address)).to.equal(expected); // ≈ 19,175 EUSD for 10 WETH
    expect((await pair.reserve0()) * (await pair.reserve1())).to.be.gt(k);
  });

  it("refuses swaps with too little output, the wrong token, or zero", async function () {
    const { pair, weth, eusd, bob, wrap } = await loadFixture(liveSystem);
    await wrap(bob, 10);
    const q = await pair.quote(await weth.getAddress(), E(1));
    await expect(pair.connect(bob).swapExactIn(await weth.getAddress(), E(1), q + 1n, bob.address))
      .to.be.revertedWithCustomError(pair, "TooLittleOut");
    await expect(pair.connect(bob).swapExactIn(bob.address, E(1), 0, bob.address)).to.be.revertedWithCustomError(pair, "WrongToken");
    await expect(pair.connect(bob).swapExactIn(await eusd.getAddress(), 0, 0, bob.address)).to.be.revertedWithCustomError(pair, "ZeroAmount");
  });

  it("adds liquidity at the pool's ratio and takes only what is needed", async function () {
    const { pair, eusd, weth, bob, open, wrap } = await loadFixture(liveSystem);
    await open(bob, 100, 50_000);
    await wrap(bob, 50);
    const supply = await pair.totalSupply();
    // Offer 20,000 EUSD and 50 WETH: only 10 WETH matches 20,000 EUSD at $2,000.
    await pair.connect(bob).addLiquidity(E(20_000), E(50), 0, bob.address);
    expect(await eusd.balanceOf(bob.address)).to.equal(E(30_000));
    expect(await weth.balanceOf(bob.address)).to.equal(E(40));
    expect(await pair.balanceOf(bob.address)).to.equal((E(20_000) * supply) / E(500_000));
    await expect(pair.connect(bob).addLiquidity(E(1_000), E(1), E(1_000_000), bob.address))
      .to.be.revertedWithCustomError(pair, "TooLittleLiquidity");
  });

  it("removes liquidity pro rata, with minimums", async function () {
    const { pair, lp } = await loadFixture(liveSystem);
    const half = (await pair.balanceOf(lp.address)) / 2n;
    await expect(pair.connect(lp).removeLiquidity(half, E(300_000), 0, lp.address)).to.be.revertedWithCustomError(pair, "TooLittleOut");
    const [a0, a1] = await pair.connect(lp).removeLiquidity.staticCall(half, 0, 0, lp.address);
    expect(a0).to.be.closeTo(E(250_000), E(1));
    expect(a1).to.be.closeTo(E(125), E(0.001));
    await pair.connect(lp).removeLiquidity(half, a0, a1, lp.address);
  });

  it("ignores tokens sent straight to it (a donation cannot move the price)", async function () {
    const { pair, eusd, bob, open } = await loadFixture(liveSystem);
    await open(bob, 10, 1_000);
    const p = await pair.spotPrice0();
    await eusd.connect(bob).transfer(await pair.getAddress(), E(1_000));
    expect(await pair.spotPrice0()).to.equal(p);
  });

  it("rejects a pool of one token with itself, and an empty first deposit", async function () {
    const { eusd, weth } = await loadFixture(liveSystem);
    const F = await ethers.getContractFactory("HimalPair");
    await expect(F.deploy(await eusd.getAddress(), await eusd.getAddress())).to.be.revertedWithCustomError(F, "SameToken");
    const p = await F.deploy(await eusd.getAddress(), await weth.getAddress());
    await expect(p.quote(await eusd.getAddress(), 1)).to.be.revertedWithCustomError(p, "EmptyPool");
  });
});
