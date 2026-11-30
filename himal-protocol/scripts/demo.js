// Himal Protocol, start to finish on the local Hardhat network. Run: npm run demo
const { ethers, network } = require("hardhat");
const { E, YEAR, FEE_10, deploySystem } = require("../test/helpers");

const f = (x, d = 2) => Number(ethers.formatEther(x)).toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
const line = (label, value) => console.log(`${label.padEnd(52)}${value}`);
const gas = async (tx) => (await (await tx).wait()).gasUsed.toString();
const forward = async (s) => {
  await network.provider.send("evm_increaseTime", [s]);
  await network.provider.send("evm_mine");
};
const mine = (n) => network.provider.send("hardhat_mine", ["0x" + n.toString(16)]);

async function main() {
  const s = await deploySystem();
  const { engine, eusd, savings, pair, liquidator, weth, governor, hgt, guardian, alice, bob, lp, saver, keeper, attacker } = s;

  console.log("\n=== 1. Deploy: 9 contracts, wired together ===");
  for (const [n, c] of [["HimalGov (HGT)", hgt], ["HimalGovernor", governor], ["HimalTimelock (2-day delay)", s.timelock], ["SafeOracle", s.oracle], ["CdpEngine", engine], ["EverestDollar (EUSD)", eusd], ["SavingsVault (sEUSD)", savings], ["HimalPair (EUSD/WETH)", pair], ["FlashLiquidator", liquidator]]) {
    line(`  ${n}`, await c.getAddress());
  }

  console.log("\n=== 2. Borrow, provide liquidity, save (ETH = $2,000, fee 5% a year) ===");
  await s.wrap(alice, 10);
  line("Alice locks 10 WETH, mints 12,000 EUSD", `gas used: ${await gas(engine.connect(alice).depositAndMint(E(10), E(12_000)))}`);
  line("  collateral ratio", `${f((await engine.collateralRatio(alice.address)) * 100n)}%`);
  await s.open(lp, 1_250, 500_000);
  await s.wrap(lp, 250);
  line("LP pools 500,000 EUSD + 250 WETH", `gas used: ${await gas(pair.connect(lp).addLiquidity(E(500_000), E(250), 0, lp.address))}`);
  await s.open(saver, 200, 100_000);
  line("Saver deposits 100,000 EUSD into sEUSD", `gas used: ${await gas(savings.connect(saver).deposit(E(100_000), saver.address))}`);

  console.log("\n=== 3. One year passes: borrowers pay 5%, savers earn it ===");
  await forward(YEAR);
  await s.setPrice(2000);
  line("drip(): interest minted to the savings vault", `gas used: ${await gas(engine.drip())}`);
  await forward(12 * 3600);
  await s.setPrice(2000);
  line("Alice now owes", `${f(await engine.debtOf(alice.address))} EUSD`);
  const earned = (await savings.maxWithdraw(saver.address)) - E(100_000);
  line("Saver's 100,000 EUSD earned", `+${f(earned)} EUSD (${f((earned * 100n) / 100_000n)}%)`);
  line("  why more than 5%: savers get the fee on ALL debt", `${f(await engine.totalDebt(), 0)} EUSD debt vs 100,000 saved`);
  line("EUSD supply vs debt owed (every EUSD backed)", `${f(await eusd.totalSupply(), 0)} <= ${f(await engine.totalDebt(), 0)}`);

  console.log("\n=== 4. Governance: HGT holders raise the fee to 10% ===");
  await hgt.transfer(bob.address, E(1_000_000));
  await hgt.connect(bob).delegate(bob.address);
  await mine(1);
  const t = [await engine.getAddress()];
  const data = [engine.interface.encodeFunctionData("setStabilityFee", [FEE_10])];
  const desc = "HIP-1: stability fee 5% -> 10%";
  line("propose", `gas used: ${await gas(governor.connect(bob).propose(t, [0], data, desc))}`);
  const id = await governor.hashProposal(t, [0], data, ethers.id(desc));
  await mine(2);
  line("vote For (1,000,000 HGT, quorum 400,000)", `gas used: ${await gas(governor.connect(bob).castVote(id, 1))}`);
  await mine(50_400);
  line("queue in the timelock (after 50,400 blocks)", `gas used: ${await gas(governor.queue(t, [0], data, ethers.id(desc)))}`);
  await forward(2 * 24 * 3600);
  await s.setPrice(2000);
  line("execute (after the 2-day delay)", `gas used: ${await gas(governor.execute(t, [0], data, ethers.id(desc)))}`);
  line("  stability fee is now", `${(await engine.stabilityFee()) === FEE_10 ? "10% a year" : "?"}`);

  console.log("\n=== 5. ETH falls to $1,550: a keeper with 0 EUSD cleans up ===");
  await s.setPrice(1550);
  line("ETH price: oracle / still in the pool", `$1,550 / $${f(((await pair.reserve0()) * E(1)) / (await pair.reserve1()), 0)}`);
  line("Alice's ratio", `${f((await engine.collateralRatio(alice.address)) * 100n)}% (< 150%: liquidatable)`);
  line("keeper's EUSD before", `${f(await eusd.balanceOf(keeper.address))}`);
  const repay = (await engine.debtOf(alice.address)) / 2n;
  line(`flash-mint ${f(repay, 0)} → liquidate → sell WETH → repay`, `gas used: ${await gas(liquidator.connect(keeper).liquidate(alice.address, repay, E(1)))}`);
  line("keeper's profit (10% bonus + selling at the pool's higher price)", "");
  line("", `+${f(await eusd.balanceOf(keeper.address))} EUSD`);
  line("Alice's ratio after", `${f((await engine.collateralRatio(alice.address)) * 100n)}%`);
  line("flash fee waiting for savers", `${f(await eusd.balanceOf(await engine.getAddress()))} EUSD`);

  console.log("\n=== 6. Attack: flash-mint 2,000,000 EUSD to fake the ETH price ===");
  const bad = await ethers.deployContract("AmmManipulator", [await eusd.getAddress(), await weth.getAddress(), await pair.getAddress(), await engine.getAddress()]);
  await s.open(attacker, 100, 30_000);
  await eusd.connect(attacker).transfer(await bad.getAddress(), E(30_000));
  await s.wrap(attacker, 1);
  await weth.connect(attacker).transfer(await bad.getAddress(), E(1));
  await bad.openVault(E(1));
  await bad.attack(E(2_000_000), saver.address); // the saver's vault: 200 WETH for 100,000 EUSD
  line("ETH price in the pool during the attack", `$${f(await bad.poolEthPriceDuring(), 0)}`);
  line("ETH price the engine uses (Chainlink-style)", `$${f(await s.oracle.price(), 0)}`);
  line("borrow 5,000 EUSD against 1 WETH at the fake price", (await bad.mintWorked()) ? "WORKED" : "refused (Unhealthy)");
  line("liquidate a healthy vault (310%) at the fake price", (await bad.liquidateWorked()) ? "WORKED" : "refused (StillHealthy)");
  line("attacker's cost (flash fee + 2 × 0.3% swap fees)", `-${f(E(30_000) - (await eusd.balanceOf(await bad.getAddress())))} EUSD`);

  console.log("\n=== 7. ETH crashes to $900: closing zone and bad debt, in the open ===");
  await s.open(bob, 20, 20_000); // $31,000 for 20,000 EUSD: 155%
  await s.setPrice(900);
  const debt = await engine.debtOf(bob.address);
  line("Bob: 20 WETH ($18,000) for", `${f(debt)} EUSD of debt (90%)`);
  await s.open(s.deployer, 1_000, 50_000);
  const needed = (E(18_000) * E(1) + E(1.1) - 1n) / E(1.1);
  line(`liquidator repays ${f(needed)} EUSD, takes all 20 WETH`, `gas used: ${await gas(engine.liquidate(bob.address, needed))}`);
  const bd = await engine.badDebt();
  line("bad debt written off (visible on-chain)", `${f(bd)} EUSD`);
  line("anyone can burn EUSD to cover it", `gas used: ${await gas(engine.coverBadDebt(bd))}`);
  line("bad debt now", `${f(await engine.badDebt())} EUSD`);

  console.log("\n=== 8. Emergency: the guardian pulls the brake ===");
  line("guardian pauses minting", `gas used: ${await gas(engine.connect(guardian).pauseMinting())}`);
  line("Alice tries to mint 100 EUSD", (await engine.connect(alice).mint(E(100)).then(() => "worked", () => "refused (MintingPaused)")));
  line("Alice repays 1,000 EUSD while paused", (await engine.connect(alice).repay(E(1_000)).then(() => "works", () => "refused")));
  line("guardian tries to unpause", (await engine.connect(guardian).unpauseMinting().then(() => "worked", () => "refused: only governance (2-day timelock)")));
  line("backing of every EUSD in circulation", `$${f(await engine.backing())}`);
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
