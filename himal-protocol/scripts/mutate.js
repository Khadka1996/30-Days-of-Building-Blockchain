// Mutation check: break one important line at a time and make sure the tests notice.
// Run: npm run mutate   (about 8 minutes; restores every file afterwards)
const fs = require("fs");
const { execSync } = require("child_process");

const ENG = "contracts/core/CdpEngine.sol";
const SAV = "contracts/core/SavingsVault.sol";
const AMM = "contracts/amm/HimalPair.sol";
const LIQ = "contracts/keepers/FlashLiquidator.sol";
const ORA = "contracts/oracle/SafeOracle.sol";
const USD = "contracts/tokens/EverestDollar.sol";
const TL = "contracts/governance/HimalTimelock.sol";

const mutations = [
  // CdpEngine
  [ENG, "mint skips the 150% check", "_requireHealthy(v.collateral, debt, oracle.price());", ""],
  [ENG, "withdraw skips the 150% check", "if (v.normDebt != 0) _requireHealthy(v.collateral, _debt(v.normDebt, r), oracle.price());", ""],
  [ENG, "minimum ratio 120% instead of 150%", "MIN_RATIO = 1.5e18", "MIN_RATIO = 1.2e18"],
  [ENG, "time does not add interest", "uint256 newRate = _accrue(r, dt);", "uint256 newRate = r;"],
  [ENG, "fees are not paid to savers", "if (fees != 0) eusd.mint(address(s), fees);", ""],
  [ENG, "flash fees stay in the engine", "uint256 held = eusd.balanceOf(address(this));", "uint256 held = 0;"],
  [ENG, "debt rounded down instead of up", "return Math.ceilDiv(normDebt * r, RAY);", "return (normDebt * r) / RAY;"],
  [ENG, "a fee change re-prices past interest", "        _drip();\n        stabilityFee = fee;", "        stabilityFee = fee;"],
  [ENG, "no hard limit on the fee", "if (fee < RAY || fee > MAX_FEE) revert FeeOutOfRange(fee);\n        _drip();", "_drip();"],
  [ENG, "debt ceiling ignored", "if (total > debtCeiling) revert CeilingReached(total, debtCeiling);", ""],
  [ENG, "dust debt allowed on repay", "if (left < MIN_DEBT) revert DustDebt(left);", ""],
  [ENG, "pause does not stop minting", "if (mintPaused) revert MintingPaused();", ""],
  [ENG, "anyone can unpause", "function unpauseMinting() external onlyGovernance {", "function unpauseMinting() external {"],
  [ENG, "anyone can pause", "if (msg.sender != guardian && msg.sender != governance) revert NotGuardian(msg.sender);", ""],
  [ENG, "close factor ignored", "if (amount > maxRepay) revert RepayTooLarge(amount, maxRepay);", ""],
  [ENG, "liquidation can leave dust (F-02)", "if (amount != debt && debt - amount < MIN_DEBT) revert DustDebt(debt - amount);", ""],
  [ENG, "closing zone takes all WETH for a tiny repay", "if (amount < needed) revert RepayTooSmall(amount, needed);", ""],
  [ENG, "bad debt hidden", "badDebt += written;", ""],
  [ENG, "withdraw forgets to update totals", "        totalCollateral -= amount;\n        if (v.normDebt", "        if (v.normDebt"],
  [ENG, "savings can be swapped later", "if (address(savings) != address(0)) revert AlreadyConnected();", ""],
  // SavingsVault
  [SAV, "no virtual shares (offset 0)", "return 6;", "return 0;"],
  [SAV, "donations counted as assets", "return booked - lockedProfit();", "return IERC20(asset()).balanceOf(address(this)) - lockedProfit();"],
  [SAV, "no profit lock", "if (block.timestamp >= unlockEnd) return 0;", "return 0;"],
  [SAV, "every report restarts the full clock (griefable)", "remaining = (locked * remaining + amount * UNLOCK_TIME + locked + amount - 1) / (locked + amount);", "remaining = UNLOCK_TIME;"],
  [SAV, "anyone can report fees", "if (msg.sender != engine) revert OnlyEngine(msg.sender);\n        if (amount == 0)", "if (amount == 0)"],
  // HimalPair
  [AMM, "no 0.3% fee", "uint256 inWithFee = amountIn * (10_000 - FEE_BPS);", "uint256 inWithFee = amountIn * 10_000;"],
  [AMM, "swap slippage limit ignored", "if (amountOut == 0 || amountOut < minOut) revert TooLittleOut(amountOut, minOut);", ""],
  [AMM, "first 1,000 LP shares not locked", "_mint(DEAD, MINIMUM_LIQUIDITY);", ""],
  // FlashLiquidator
  [LIQ, "callback does not check the initiator", "if (initiator != address(this)) revert UntrustedInitiator(initiator);", ""],
  [LIQ, "callback does not check the lender", "if (msg.sender != address(eusd)) revert UntrustedLender(msg.sender);", ""],
  [LIQ, "minProfit ignored", "if (profit < minProfit) revert NotEnoughProfit(profit, minProfit);", ""],
  // SafeOracle
  [ORA, "stale prices accepted", "block.timestamp - updatedAt > MAX_PRICE_AGE", "false"],
  [ORA, "clamped prices accepted", "if (answer <= _feedMin || answer >= _feedMax) revert PriceOutOfBounds(answer);", ""],
  // EverestDollar
  [USD, "anyone can mint EUSD", "function mint(address to, uint256 amount) external onlyEngine {", "function mint(address to, uint256 amount) external {"],
  [USD, "flash mints are free", "return Math.ceilDiv(value * FLASH_FEE_BPS, 10_000);", "return 0;"],
  // HimalTimelock
  [TL, "the guardian cannot cancel", "_grantRole(CANCELLER_ROLE, guardian);", ""],
];

// If the run is stopped half-way (Ctrl-C), put the original file back before exiting.
let restore = null;
for (const sig of ["SIGINT", "SIGTERM"]) {
  process.on(sig, () => {
    if (restore) restore();
    process.exit(130);
  });
}

let caught = 0;
for (const [file, name, from, to] of mutations) {
  const orig = fs.readFileSync(file, "utf8");
  restore = () => fs.writeFileSync(file, orig);
  if (!orig.includes(from)) throw new Error(`mutation "${name}": text not found`);
  fs.writeFileSync(file, orig.replace(from, to));
  let failed = false;
  try {
    execSync("npx hardhat test", { stdio: "pipe", env: { ...process.env, FUZZ_RUNS: "15" } });
  } catch {
    failed = true;
  } finally {
    restore();
    restore = null;
  }
  if (failed) caught++;
  console.log(`${failed ? "caught " : "MISSED "} ${name}`);
}
console.log(`\nmutation check: ${caught} of ${mutations.length} broken versions caught`);
process.exitCode = caught === mutations.length ? 0 : 1;
