// The attacks a real DeFi protocol faces, run against the whole system.
const { expect } = require("chai");
const { ethers } = require("hardhat");
const { loadFixture, time, mine } = require("@nomicfoundation/hardhat-network-helpers");
const { E, FEE_20, liveSystem } = require("./helpers");

async function attackFixture() {
  const s = await liveSystem();
  await s.open(s.alice, 10, 12_000); // $20,000 of WETH for 12,000 EUSD: 166%, healthy
  return s;
}

describe("Attacks on Himal Protocol", function () {
  it("ORACLE MANIPULATION: a 2M EUSD flash mint pumps the pool's ETH price 25×, the protocol does not care", async function () {
    const { eusd, weth, pair, engine, alice, attacker, open, wrap } = await loadFixture(attackFixture);
    const bad = await ethers.deployContract("AmmManipulator", [
      await eusd.getAddress(), await weth.getAddress(), await pair.getAddress(), await engine.getAddress(),
    ]);
    // The attacker pays the flash fee and the swap fees from his own pocket.
    await open(attacker, 100, 20_000);
    await eusd.connect(attacker).transfer(await bad.getAddress(), E(20_000));
    await wrap(attacker, 1);
    await weth.connect(attacker).transfer(await bad.getAddress(), E(1));
    await bad.openVault(E(1));
    await bad.attack(E(2_000_000), alice.address);
    const during = await bad.poolEthPriceDuring();
    expect(during).to.be.gt(E(45_000)); // the pool said 1 ETH = over $45,000 ...
    expect(await engine.collateralRatio(alice.address)).to.be.closeTo(E(1.6667), E(0.001)); // ... the engine still used $2,000
    expect(await bad.liquidateWorked()).to.equal(false); // a healthy vault stays safe
    expect(await bad.mintWorked()).to.equal(false); // and no borrowing against the fake price
    expect(await eusd.balanceOf(await bad.getAddress())).to.be.lt(E(20_000)); // the attack only cost money
  });

  it("FLASH-LOAN GOVERNANCE: HGT received after a proposal opens gives no votes on it", async function () {
    const { hgt, governor, engine, deployer, alice, attacker } = await loadFixture(attackFixture);
    await hgt.transfer(alice.address, E(500_000));
    await hgt.connect(alice).delegate(alice.address);
    await mine(1);
    const t = [await engine.getAddress()];
    const data = [engine.interface.encodeFunctionData("setDebtCeiling", [E(20_000_000)])];
    await governor.connect(alice).propose(t, [0], data, "HIP-7");
    const id = await governor.hashProposal(t, [0], data, ethers.id("HIP-7"));
    // The attacker "borrows" 3,000,000 HGT (30% of all HGT) after the proposal is made.
    await hgt.connect(deployer).transfer(attacker.address, E(3_000_000));
    await hgt.connect(attacker).delegate(attacker.address);
    await mine(2);
    await governor.connect(attacker).castVote(id, 0); // Against
    const [against, forVotes] = await governor.proposalVotes(id);
    expect(against).to.equal(0); // votes are counted at the snapshot block, before he had any
    expect(forVotes).to.equal(0);
  });

  it("HOSTILE TAKEOVER: a whale passes a harmful proposal, the guardian cancels it in the 2-day window", async function () {
    const { hgt, governor, timelock, engine, guardian, deployer, attacker } = await loadFixture(attackFixture);
    await hgt.connect(deployer).transfer(attacker.address, E(1_000_000));
    await hgt.connect(attacker).delegate(attacker.address);
    await mine(1);
    // Max fee + a 1-wei ceiling: hurts every borrower. (Stealing funds is impossible: no function allows it.)
    const t = [await engine.getAddress(), await engine.getAddress()];
    const data = [
      engine.interface.encodeFunctionData("setStabilityFee", [FEE_20]),
      engine.interface.encodeFunctionData("setDebtCeiling", [1n]),
    ];
    const desc = "HIP-666: totally normal";
    await governor.connect(attacker).propose(t, [0, 0], data, desc);
    const id = await governor.hashProposal(t, [0, 0], data, ethers.id(desc));
    await mine(2);
    await governor.connect(attacker).castVote(id, 1); // nobody else shows up to vote
    await mine(50_400);
    await governor.queue(t, [0, 0], data, ethers.id(desc));
    const salt = ethers.toBeHex((BigInt(await governor.getAddress()) << 96n) ^ BigInt(ethers.id(desc)), 32);
    const op = await timelock.hashOperationBatch(t, [0, 0], data, ethers.ZeroHash, salt);
    await timelock.connect(guardian).cancel(op);
    await time.increase(2 * 24 * 3600);
    await expect(governor.execute(t, [0, 0], data, ethers.id(desc))).to.be.reverted;
    expect(await engine.debtCeiling()).to.equal(E(10_000_000));
  });

  it("CALLBACK SPOOFING: nobody else can start a flash loan 'for' the FlashLiquidator", async function () {
    const { eusd, liquidator, attacker, alice, open } = await loadFixture(attackFixture);
    await open(attacker, 10, 1_000);
    // Some EUSD sits in the liquidator: a spoofed loan would make it pay fees out of this.
    await eusd.connect(attacker).transfer(await liquidator.getAddress(), E(500));
    await expect(eusd.connect(attacker).flashLoan(await liquidator.getAddress(), await eusd.getAddress(), E(100_000), ethers.AbiCoder.defaultAbiCoder().encode(["address"], [alice.address])))
      .to.be.revertedWithCustomError(liquidator, "UntrustedInitiator");
    await expect(liquidator.connect(attacker).onFlashLoan(await liquidator.getAddress(), await eusd.getAddress(), 1, 0, "0x"))
      .to.be.revertedWithCustomError(liquidator, "UntrustedLender");
    await expect(liquidator.connect(attacker).liquidate(alice.address, 1, 0)).to.be.revertedWithCustomError(liquidator, "OwnableUnauthorizedAccount");
    expect(await eusd.balanceOf(await liquidator.getAddress())).to.equal(E(500));
  });

  it("SANDWICH: someone dumps WETH right before a flash liquidation; minProfit makes it revert, not lose", async function () {
    const { liquidator, pair, weth, keeper, alice, attacker, wrap, setPrice, eusd } = await loadFixture(attackFixture);
    await setPrice(1500); // Alice: $15,000 for 12,000 EUSD = 125%
    const repay = E(6_000);
    const seized = (repay * E(1.1)) / E(1500); // 4.4 WETH
    const out = await pair.quote(await weth.getAddress(), seized);
    const expectedProfit = out - repay - (repay * 5n + 9_999n) / 10_000n;
    // minProfit is exact: asking for 1 wei more than the liquidation can make is refused.
    await expect(liquidator.connect(keeper).liquidate(alice.address, repay, expectedProfit + 1n))
      .to.be.revertedWithCustomError(liquidator, "NotEnoughProfit");
    expect(await liquidator.connect(keeper).liquidate.staticCall(alice.address, repay, expectedProfit)).to.equal(expectedProfit);
    // Front-run: the attacker sells 100 WETH into the pool, so seized WETH now buys less EUSD.
    await wrap(attacker, 100);
    await pair.connect(attacker).swapExactIn(await weth.getAddress(), E(100), 0, attacker.address);
    await expect(liquidator.connect(keeper).liquidate(alice.address, repay, expectedProfit)).to.be.reverted;
    expect(await eusd.balanceOf(keeper.address)).to.equal(0); // lost nothing but gas
  });

  it("PROTOCOL ROLES: only the timelock changes parameters; the guardian only pauses", async function () {
    const { engine, attacker, guardian } = await loadFixture(attackFixture);
    for (const [fn, args] of [["setStabilityFee", [FEE_20]], ["setDebtCeiling", [1n]], ["unpauseMinting", []]]) {
      await expect(engine.connect(attacker)[fn](...args)).to.be.revertedWithCustomError(engine, "NotGovernance");
      await expect(engine.connect(guardian)[fn](...args)).to.be.revertedWithCustomError(engine, "NotGovernance");
    }
    await expect(engine.connect(attacker).pauseMinting()).to.be.revertedWithCustomError(engine, "NotGuardian");
    await expect(engine.connect(attacker).connectSavings(attacker.address)).to.be.revertedWithCustomError(engine, "NotDeployer");
  });
});
