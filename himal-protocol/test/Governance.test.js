// HGT governance: Governor → 2-day timelock → engine parameters, and the guardian's veto.
const { expect } = require("chai");
const { ethers } = require("hardhat");
const { loadFixture, time, mine } = require("@nomicfoundation/hardhat-network-helpers");
const { E, FEE_10, FEE_25, deploySystem } = require("./helpers");

const VOTING_PERIOD = 50_400;
const DELAY = 2 * 24 * 3600;
// Governor ProposalState
const Active = 1n, Canceled = 2n, Succeeded = 4n, Queued = 5n, Executed = 7n;

async function govFixture() {
  const s = await deploySystem();
  // The treasury gives 1,000,000 HGT (10%) to Alice and Bob each; both delegate to themselves.
  await s.hgt.transfer(s.alice.address, E(1_000_000));
  await s.hgt.transfer(s.bob.address, E(1_000_000));
  await s.hgt.connect(s.alice).delegate(s.alice.address);
  await s.hgt.connect(s.bob).delegate(s.bob.address);
  await mine(1);
  /** Run one proposal from start to Succeeded. Returns its id and arguments. */
  s.pass = async (calls, description, voters = [s.alice, s.bob]) => {
    const targets = calls.map(() => s.engine.getAddress());
    const t = await Promise.all(targets);
    const values = calls.map(() => 0);
    const data = calls.map(([fn, args]) => s.engine.interface.encodeFunctionData(fn, args));
    await s.governor.connect(s.alice).propose(t, values, data, description);
    const id = await s.governor.hashProposal(t, values, data, ethers.id(description));
    await mine(2);
    for (const v of voters) await s.governor.connect(v).castVote(id, 1); // 1 = For
    await mine(VOTING_PERIOD);
    return { id, args: [t, values, data, ethers.id(description)] };
  };
  return s;
}

describe("Governance — Governor + Timelock", function () {
  it("wiring: only the governor proposes, anyone executes, the guardian can cancel, nobody is admin", async function () {
    const { timelock, governor, guardian, deployer } = await loadFixture(govFixture);
    const g = await governor.getAddress();
    expect(await timelock.hasRole(await timelock.PROPOSER_ROLE(), g)).to.equal(true);
    expect(await timelock.hasRole(await timelock.PROPOSER_ROLE(), guardian.address)).to.equal(false);
    expect(await timelock.hasRole(await timelock.CANCELLER_ROLE(), guardian.address)).to.equal(true);
    expect(await timelock.hasRole(await timelock.EXECUTOR_ROLE(), ethers.ZeroAddress)).to.equal(true);
    expect(await timelock.hasRole(await timelock.DEFAULT_ADMIN_ROLE(), deployer.address)).to.equal(false);
    expect(await timelock.getMinDelay()).to.equal(DELAY);
    expect(await governor.votingPeriod()).to.equal(VOTING_PERIOD);
    expect(await governor.proposalThreshold()).to.equal(E(10_000));
  });

  it("a proposal to raise the fee to 10%: propose → vote → queue → wait 2 days → execute", async function () {
    const { governor, engine, guardian, pass } = await loadFixture(govFixture);
    await engine.connect(guardian).pauseMinting();
    const { id, args } = await pass([["setStabilityFee", [FEE_10]], ["unpauseMinting", []]], "HIP-1: fee 10%, unpause");
    expect(await governor.state(id)).to.equal(Succeeded);
    await governor.queue(...args);
    expect(await governor.state(id)).to.equal(Queued);
    await expect(governor.execute(...args)).to.be.reverted; // too early
    await time.increase(DELAY);
    await governor.execute(...args);
    expect(await governor.state(id)).to.equal(Executed);
    expect(await engine.stabilityFee()).to.equal(FEE_10);
    expect(await engine.mintPaused()).to.equal(false);
  });

  it("a passed proposal still cannot break the hard limits in the code", async function () {
    const { governor, engine, pass } = await loadFixture(govFixture);
    const { args } = await pass([["setStabilityFee", [FEE_25]]], "HIP-2: fee 25%");
    await governor.queue(...args);
    await time.increase(DELAY);
    await expect(governor.execute(...args)).to.be.reverted; // FeeOutOfRange inside the call
    expect(await engine.stabilityFee()).to.not.equal(FEE_25);
  });

  it("the guardian can cancel a queued proposal during the 2-day delay", async function () {
    const { governor, timelock, engine, guardian, pass } = await loadFixture(govFixture);
    const { id, args } = await pass([["setDebtCeiling", [E(1)]]], "HIP-3: tiny ceiling");
    await governor.queue(...args);
    const opId = await timelock.hashOperationBatch(args[0], args[1], args[2], ethers.ZeroHash, await saltOf(governor, args[3]));
    await timelock.connect(guardian).cancel(opId);
    expect(await governor.state(id)).to.equal(Canceled);
    await time.increase(DELAY);
    await expect(governor.execute(...args)).to.be.reverted;
    expect(await engine.debtCeiling()).to.equal(E(10_000_000));
  });

  it("needs 10,000 HGT of votes to propose and 4% of all HGT to pass", async function () {
    const { governor, hgt, engine, carol, alice, pass } = await loadFixture(govFixture);
    await hgt.transfer(carol.address, E(9_999));
    await hgt.connect(carol).delegate(carol.address);
    await mine(1);
    const data = [engine.interface.encodeFunctionData("setDebtCeiling", [E(1)])];
    await expect(governor.connect(carol).propose([await engine.getAddress()], [0], data, "spam"))
      .to.be.revertedWithCustomError(governor, "GovernorInsufficientProposerVotes");
    // Alice alone has 10% of the supply: well above the 4% quorum.
    const { id } = await pass([["setDebtCeiling", [E(5_000_000)]]], "HIP-4", [alice]);
    expect(await governor.state(id)).to.equal(Succeeded);
    expect(await governor.quorum((await ethers.provider.getBlockNumber()) - 1)).to.equal(E(400_000));
  });

  it("voting closes after the voting period", async function () {
    const { governor, engine, alice, bob } = await loadFixture(govFixture);
    const t = [await engine.getAddress()];
    const data = [engine.interface.encodeFunctionData("setDebtCeiling", [E(1)])];
    await governor.connect(alice).propose(t, [0], data, "HIP-5");
    const id = await governor.hashProposal(t, [0], data, ethers.id("HIP-5"));
    await mine(2);
    expect(await governor.state(id)).to.equal(Active);
    await mine(VOTING_PERIOD);
    await expect(governor.connect(bob).castVote(id, 1)).to.be.revertedWithCustomError(governor, "GovernorUnexpectedProposalState");
  });
});

/** GovernorTimelockControl salts timelock operations with the governor address XOR the description hash. */
async function saltOf(governor, descriptionHash) {
  const g = BigInt(await governor.getAddress()) << 96n;
  return ethers.toBeHex(g ^ BigInt(descriptionHash), 32);
}
