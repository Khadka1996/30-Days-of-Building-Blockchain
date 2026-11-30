const { ethers } = require("hardhat");

const E = (n) => ethers.parseEther(String(n));
const RAY = 10n ** 27n;
const YEAR = 365 * 24 * 3600;
// Per-second stability fees (RAY), computed as (1 + APR)^(1 / seconds in a year).
const FEE_0 = RAY;
const FEE_5 = 1000000001547125957863212449n; // 5% a year
const FEE_10 = 1000000003022265980097387650n; // 10% a year
const FEE_20 = 1000000005781378656804591713n; // 20% a year (the hard maximum)
const FEE_25 = 1000000007075835619725814915n; // 25% a year (above the maximum)
const RUNS = Number(process.env.FUZZ_RUNS || 25); // random runs per invariant suite
const STEPS = Number(process.env.FUZZ_STEPS || 30); // max actions per run
const PRICE = 2000n * 10n ** 8n; // $2,000 per ETH (8 decimals, like Chainlink)

/** Send a transaction; return true if it succeeded, false if it reverted. */
async function ok(p) {
  try {
    await (await p).wait();
    return true;
  } catch {
    return false;
  }
}

/**
 * The whole protocol, deployed the way the deploy script does it:
 * HGT → Timelock → Governor → price feed + SafeOracle → WETH → CdpEngine (creates EUSD)
 * → SavingsVault (connected once) → EUSD/WETH pool → FlashLiquidator.
 */
async function deploySystem(opts = {}) {
  const [deployer, guardian, alice, bob, carol, lp, saver, keeper, attacker] = await ethers.getSigners();
  const hgt = await ethers.deployContract("HimalGov", [deployer.address]);
  // The timelock needs the governor's address and the governor needs the timelock's: compute
  // the governor's address in advance from the deployer's next nonce.
  const nonce = await deployer.getNonce();
  const governorAddr = ethers.getCreateAddress({ from: deployer.address, nonce: nonce + 1 });
  const timelock = await ethers.deployContract("HimalTimelock", [governorAddr, guardian.address]);
  const governor = await ethers.deployContract("HimalGovernor", [await hgt.getAddress(), await timelock.getAddress()]);
  if ((await governor.getAddress()) !== governorAddr) throw new Error("governor address prediction failed");

  const feed = await ethers.deployContract("EthUsdFeed", [PRICE, 1n * 10n ** 8n, 100_000n * 10n ** 8n, deployer.address]);
  const oracle = await ethers.deployContract("SafeOracle", [await feed.getAddress()]);
  const weth = await ethers.deployContract("WETH");
  const engine = await ethers.deployContract("CdpEngine", [
    await weth.getAddress(),
    await oracle.getAddress(),
    await timelock.getAddress(),
    guardian.address,
    opts.fee ?? FEE_5,
    opts.ceiling ?? E(10_000_000),
  ]);
  const eusd = await ethers.getContractAt("EverestDollar", await engine.eusd());
  const savings = await ethers.deployContract("SavingsVault", [await eusd.getAddress(), await engine.getAddress()]);
  await engine.connectSavings(await savings.getAddress());
  const pair = await ethers.deployContract("HimalPair", [await eusd.getAddress(), await weth.getAddress()]);
  const liquidator = await ethers.deployContract("FlashLiquidator", [
    await engine.getAddress(),
    await eusd.getAddress(),
    await weth.getAddress(),
    await pair.getAddress(),
    keeper.address,
  ]);

  const s = {
    deployer, guardian, alice, bob, carol, lp, saver, keeper, attacker,
    hgt, timelock, governor, feed, oracle, weth, engine, eusd, savings, pair, liquidator,
  };

  /** Wrap `eth` ETH into WETH for `who` and approve the engine and the pool to use it. */
  s.wrap = async (who, eth) => {
    await weth.connect(who).deposit({ value: E(eth) });
    await weth.connect(who).approve(await engine.getAddress(), ethers.MaxUint256);
    await weth.connect(who).approve(await pair.getAddress(), ethers.MaxUint256);
    await eusd.connect(who).approve(await pair.getAddress(), ethers.MaxUint256);
    await eusd.connect(who).approve(await savings.getAddress(), ethers.MaxUint256);
  };
  /** Lock `eth` WETH and mint `usd` EUSD for `who`. */
  s.open = async (who, eth, usd) => {
    await s.wrap(who, eth);
    await engine.connect(who).depositAndMint(E(eth), E(usd));
  };
  /** Set the ETH price in dollars (the feed has 8 decimals). Also refreshes its timestamp. */
  s.setPrice = (usd) => feed.setPrice(BigInt(Math.round(usd * 1e8)));
  return s;
}

/** deploySystem + a pool with $1M of liquidity (500,000 EUSD + 250 WETH at $2,000) and a saver. */
async function liveSystem() {
  const s = await deploySystem();
  // The liquidity provider borrows 500,000 EUSD against 1,000 ETH ($2M, 400%) and pools it.
  await s.open(s.lp, 1_250, 500_000);
  await s.wrap(s.lp, 250);
  await s.pair.connect(s.lp).addLiquidity(E(500_000), E(250), 0, s.lp.address);
  // A saver: borrows 100,000 EUSD and puts it in sEUSD.
  await s.open(s.saver, 200, 100_000);
  await s.savings.connect(s.saver).deposit(E(100_000), s.saver.address);
  return s;
}

module.exports = { E, RAY, YEAR, FEE_0, FEE_5, FEE_10, FEE_20, FEE_25, RUNS, STEPS, PRICE, ok, deploySystem, liveSystem };
