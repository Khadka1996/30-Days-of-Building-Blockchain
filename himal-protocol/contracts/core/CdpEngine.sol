// SPDX-License-Identifier: MIT OR Apache-2.0
pragma solidity 0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {EverestDollar} from "../tokens/EverestDollar.sol";

interface IOracle {
    function price() external view returns (uint256);
}

interface ISavingsVault {
    function asset() external view returns (address);
    function engine() external view returns (address);
    function notifyReward(uint256 amount) external;
}

/// @title CdpEngine — the heart of Himal Protocol
/// @author Manish Khadka
/// @notice Lock WETH, mint EUSD against it, pay a yearly stability fee, and get liquidated if
///         your WETH falls below 150% of your debt.
///
///         1. Debt grows every second by the stability fee (say 5% a year), like interest on a loan.
///            It is tracked with one shared `rate` index, so no loop over users is ever needed:
///            your debt = your normalised debt × rate.
///         2. The fee is not kept by anyone: every `drip()` mints the new interest as EUSD straight
///            into the savings vault (sEUSD), so savers earn exactly what borrowers pay.
///         3. Below 150% anyone can liquidate (Day 19 rules: half the debt at a time for 10% bonus
///            WETH; under 110% the vault is closed in one go; what the WETH cannot cover is
///            written off as `badDebt`, in the open).
///
///         Who can change what:
///         - GOVERNANCE (the HGT Governor's timelock, 2-day delay): stability fee and debt ceiling,
///           only inside hard limits written in this code (fee ≤ 20% a year, ceiling ≤ 100M EUSD),
///           and un-pausing.
///         - GUARDIAN (a multisig): can only PAUSE new minting, instantly. It cannot move money,
///           change a parameter or un-pause. Repay, deposit, withdraw and liquidation never pause.
///         - Nobody can change the oracle, the collateral, the liquidation rules or take user funds.
contract CdpEngine is ReentrancyGuard {
    using SafeERC20 for IERC20;

    // ---------------------------------------------------------------- settings
    uint256 public constant WAD = 1e18;
    uint256 public constant RAY = 1e27;
    uint256 public constant MIN_RATIO = 1.5e18; // WETH must be worth ≥ 150% of the debt
    uint256 public constant LIQ_BONUS = 0.1e18; // liquidators get 10% extra WETH
    uint256 public constant CLOSE_FACTOR = 0.5e18; // at most half a debt per normal liquidation
    uint256 public constant MIN_DEBT = 100e18; // no dust vaults too small to be worth liquidating
    /// @notice Highest stability fee governance can ever set: 20% a year, as a per-second rate (RAY).
    // slither-disable-next-line too-many-digits (a RAY constant: 27 decimals is its format)
    uint256 public constant MAX_FEE = 1000000005781378656804591713;
    /// @notice Highest debt ceiling governance can ever set.
    uint256 public constant HARD_CEILING = 100_000_000e18;

    // solhint-disable immutable-vars-naming
    IERC20 public immutable weth;
    IOracle public immutable oracle;
    EverestDollar public immutable eusd;
    /// @notice The timelock that executes passed HGT proposals.
    address public immutable governance;
    /// @notice The emergency multisig. It can only pause new minting.
    address public immutable guardian;
    address private immutable _deployer;
    // solhint-enable immutable-vars-naming

    struct Vault {
        uint256 collateral; // WETH locked, in wei
        uint256 normDebt; // debt ÷ rate at the time it was taken (RAY maths)
    }

    mapping(address => Vault) public vaults;
    /// @notice The savings vault that receives every fee. Connected once, then fixed.
    ISavingsVault public savings;

    /// @notice WETH locked in all vaults, counted (not read from the balance).
    uint256 public totalCollateral;
    /// @notice Normalised debt of all vaults together.
    uint256 public totalNormDebt;
    /// @notice The interest index: starts at 1.0 (RAY) and grows by the stability fee every second.
    uint256 public rate = RAY;
    uint256 public lastDrip;
    /// @notice Per-second fee as a RAY number: 1.0000000015e27 ≈ 5% a year.
    uint256 public stabilityFee;
    /// @notice The most EUSD debt that can be outstanding.
    uint256 public debtCeiling;
    /// @notice EUSD still in circulation whose vault ran out of WETH. Shown openly, never hidden.
    uint256 public badDebt;
    /// @notice When true, nobody can mint NEW EUSD. Everything that makes the system safer still works.
    bool public mintPaused;

    event SavingsConnected(address indexed savings);
    event Deposited(address indexed user, uint256 amount);
    event Withdrawn(address indexed user, uint256 amount);
    event Minted(address indexed user, uint256 amount);
    event Repaid(address indexed user, uint256 amount);
    event Liquidated(address indexed user, address indexed liquidator, uint256 repaid, uint256 seized, uint256 badDebt);
    event Dripped(uint256 rate, uint256 fees, uint256 flashFees);
    event BadDebtCovered(address indexed by, uint256 amount);
    event StabilityFeeSet(uint256 fee);
    event DebtCeilingSet(uint256 ceiling);
    event MintPaused(address indexed by);
    event MintUnpaused();

    error ZeroAddress();
    error ZeroAmount();
    error NotDeployer();
    error AlreadyConnected();
    error BadSavings();
    error NotConnected();
    error NotGovernance(address caller);
    error NotGuardian(address caller);
    error FeeOutOfRange(uint256 fee);
    error CeilingOutOfRange(uint256 ceiling);
    error MintingPaused();
    error Unhealthy(uint256 ratio);
    error StillHealthy(uint256 ratio);
    error DustDebt(uint256 debt);
    error CeilingReached(uint256 totalDebt, uint256 ceiling);
    error RepayTooLarge(uint256 amount, uint256 max);
    error RepayTooSmall(uint256 amount, uint256 needed);
    error NotEnough(uint256 amount, uint256 available);

    constructor(
        IERC20 weth_,
        IOracle oracle_,
        address governance_,
        address guardian_,
        uint256 stabilityFee_,
        uint256 debtCeiling_
    ) {
        if (address(weth_) == address(0) || address(oracle_) == address(0)) revert ZeroAddress();
        if (governance_ == address(0) || guardian_ == address(0)) revert ZeroAddress();
        if (stabilityFee_ < RAY || stabilityFee_ > MAX_FEE) revert FeeOutOfRange(stabilityFee_);
        if (debtCeiling_ == 0 || debtCeiling_ > HARD_CEILING) revert CeilingOutOfRange(debtCeiling_);
        weth = weth_;
        oracle = oracle_;
        governance = governance_;
        guardian = guardian_;
        stabilityFee = stabilityFee_;
        debtCeiling = debtCeiling_;
        _deployer = msg.sender;
        lastDrip = block.timestamp;
        eusd = new EverestDollar(); // this engine becomes the token's only minter, forever
    }

    modifier onlyGovernance() {
        if (msg.sender != governance) revert NotGovernance(msg.sender);
        _;
    }

    /// @notice Connect the savings vault, once. It must hold EUSD and point back at this engine.
    function connectSavings(ISavingsVault savings_) external {
        if (msg.sender != _deployer) revert NotDeployer();
        if (address(savings) != address(0)) revert AlreadyConnected();
        if (savings_.asset() != address(eusd) || savings_.engine() != address(this)) revert BadSavings();
        savings = savings_;
        emit SavingsConnected(address(savings_));
    }

    // ---------------------------------------------------------------- vault owner actions

    /// @notice Lock WETH in your vault. Works even when minting is paused or the price is broken.
    function deposit(uint256 amount) public nonReentrant {
        if (amount == 0) revert ZeroAmount();
        vaults[msg.sender].collateral += amount;
        totalCollateral += amount;
        emit Deposited(msg.sender, amount);
        weth.safeTransferFrom(msg.sender, address(this), amount);
    }

    /// @notice Mint new EUSD against your WETH. Your vault must stay at 150% or more.
    function mint(uint256 amount) public nonReentrant {
        if (mintPaused) revert MintingPaused();
        if (amount == 0) revert ZeroAmount();
        if (address(savings) == address(0)) revert NotConnected();
        uint256 r = _drip();
        Vault storage v = vaults[msg.sender];
        // Rounded up: the borrower owes at least what they received.
        uint256 dNorm = Math.ceilDiv(amount * RAY, r);
        v.normDebt += dNorm;
        totalNormDebt += dNorm;
        uint256 debt = _debt(v.normDebt, r);
        if (debt < MIN_DEBT) revert DustDebt(debt);
        uint256 total = _debt(totalNormDebt, r);
        if (total > debtCeiling) revert CeilingReached(total, debtCeiling);
        _requireHealthy(v.collateral, debt, oracle.price());
        emit Minted(msg.sender, amount);
        eusd.mint(msg.sender, amount);
    }

    /// @notice Lock WETH and mint EUSD in one transaction.
    function depositAndMint(uint256 collateral, uint256 amount) external {
        deposit(collateral);
        mint(amount);
    }

    /// @notice Burn `amount` of your EUSD to pay back part of your debt (fees included).
    function repay(uint256 amount) external nonReentrant {
        _repay(amount, false);
    }

    /// @notice Pay back your whole debt, to the last wei of interest. Returns what was burned.
    function repayAll() external nonReentrant returns (uint256 paid) {
        paid = _repay(0, true);
    }

    /// @notice Take WETH out. With debt left the vault must stay at 150% (and the price must be
    ///         good); with no debt it always works.
    function withdraw(uint256 amount) external nonReentrant {
        if (amount == 0) revert ZeroAmount();
        uint256 r = _drip();
        Vault storage v = vaults[msg.sender];
        if (amount > v.collateral) revert NotEnough(amount, v.collateral);
        v.collateral -= amount;
        totalCollateral -= amount;
        if (v.normDebt != 0) _requireHealthy(v.collateral, _debt(v.normDebt, r), oracle.price());
        emit Withdrawn(msg.sender, amount);
        weth.safeTransfer(msg.sender, amount);
    }

    // ---------------------------------------------------------------- liquidation (never paused)

    /// @notice Anyone can fix an unsafe vault: burn `amount` of your EUSD against `user`'s debt and
    ///         get that value in WETH plus 10% (at most half the debt at once). Under 110% the
    ///         vault must be closed in one go; what the WETH cannot cover becomes `badDebt`.
    // slither-disable-next-line cyclomatic-complexity (two zones and the bad-debt path, kept in one place on purpose)
    function liquidate(address user, uint256 amount) external nonReentrant returns (uint256 seized) {
        if (amount == 0) revert ZeroAmount();
        uint256 r = _drip();
        Vault storage v = vaults[user];
        uint256 px = oracle.price();
        // Collateral value × 1e18, kept unrounded so every comparison below is exact.
        uint256 cv = v.collateral * px;
        uint256 debt = _debt(v.normDebt, r);
        if (debt == 0 || cv >= debt * MIN_RATIO) revert StillHealthy(_ratio(cv, debt));

        if (cv >= debt * (WAD + LIQ_BONUS)) {
            // Normal zone (110% … 150%): taking 110% for every 100% repaid can never push the
            // vault under 110%, so a normal liquidation never creates bad debt.
            // A small vault, where half would leave less than MIN_DEBT, can be closed in one go;
            // otherwise what is left must be 0 or at least MIN_DEBT, so no vault becomes dust that
            // is not worth anyone's gas to liquidate (F-02).
            uint256 maxRepay = (debt * CLOSE_FACTOR) / WAD;
            if (debt - maxRepay < MIN_DEBT) maxRepay = debt;
            if (amount > maxRepay) revert RepayTooLarge(amount, maxRepay);
            if (amount != debt && debt - amount < MIN_DEBT) revert DustDebt(debt - amount);
            seized = (amount * (WAD + LIQ_BONUS)) / px; // rounds down, in the system's favour
            if (seized > v.collateral) seized = v.collateral;
        } else {
            // Closing zone (under 110%): all the WETH goes, and the liquidator must repay the
            // whole debt if the WETH covers it, or at least the WETH's value minus 10% if not.
            uint256 needed = cv >= debt * WAD ? debt : Math.ceilDiv(cv, WAD + LIQ_BONUS);
            if (amount > debt) revert RepayTooLarge(amount, debt);
            if (amount < needed) revert RepayTooSmall(amount, needed);
            seized = v.collateral;
        }

        // Rounded down: a partial repayment removes slightly less debt, never more.
        uint256 dNorm = amount == debt ? v.normDebt : (amount * RAY) / r;
        v.collateral -= seized;
        totalCollateral -= seized;
        v.normDebt -= dNorm;
        totalNormDebt -= dNorm;
        uint256 written = 0;
        if (v.collateral == 0 && v.normDebt != 0) {
            written = _debt(v.normDebt, r);
            badDebt += written;
            totalNormDebt -= v.normDebt;
            v.normDebt = 0;
        }
        emit Liquidated(user, msg.sender, amount, seized, written);
        eusd.burn(msg.sender, amount);
        weth.safeTransfer(msg.sender, seized);
    }

    /// @notice Burn your own EUSD to wipe out bad debt (a recapitalisation). Anyone can do it.
    function coverBadDebt(uint256 amount) external nonReentrant {
        if (amount == 0) revert ZeroAmount();
        if (amount > badDebt) revert NotEnough(amount, badDebt);
        badDebt -= amount;
        emit BadDebtCovered(msg.sender, amount);
        eusd.burn(msg.sender, amount);
    }

    /// @notice Bring the interest index up to date and pay the new fees to savers. Anyone can call it;
    ///         every other action calls it first.
    function drip() external nonReentrant returns (uint256) {
        return _drip();
    }

    // ---------------------------------------------------------------- governance and guardian

    /// @notice Set the per-second stability fee (RAY). Old debt is charged the old fee up to now.
    function setStabilityFee(uint256 fee) external onlyGovernance nonReentrant {
        if (fee < RAY || fee > MAX_FEE) revert FeeOutOfRange(fee);
        _drip();
        stabilityFee = fee;
        emit StabilityFeeSet(fee);
    }

    function setDebtCeiling(uint256 ceiling) external onlyGovernance {
        if (ceiling == 0 || ceiling > HARD_CEILING) revert CeilingOutOfRange(ceiling);
        debtCeiling = ceiling;
        emit DebtCeilingSet(ceiling);
    }

    /// @notice Emergency brake: stop new minting at once. The guardian or governance can pull it.
    function pauseMinting() external {
        if (msg.sender != guardian && msg.sender != governance) revert NotGuardian(msg.sender);
        mintPaused = true;
        emit MintPaused(msg.sender);
    }

    /// @notice Only governance (2-day timelock) can release the brake.
    function unpauseMinting() external onlyGovernance {
        mintPaused = false;
        emit MintUnpaused();
    }

    // ---------------------------------------------------------------- views

    /// @notice The interest index as it would be after a drip right now.
    function currentRate() public view returns (uint256) {
        return _accrue(rate, block.timestamp - lastDrip);
    }

    /// @notice What `user` owes right now, fees included (rounded up).
    function debtOf(address user) public view returns (uint256) {
        return _debt(vaults[user].normDebt, currentRate());
    }

    /// @notice All EUSD debt right now, fees included.
    function totalDebt() public view returns (uint256) {
        return _debt(totalNormDebt, currentRate());
    }

    /// @notice A vault's collateral ratio with 18 decimals (1.5e18 = 150%); max when no debt.
    function collateralRatio(address user) external view returns (uint256) {
        return _ratio(vaults[user].collateral * oracle.price(), debtOf(user));
    }

    /// @notice True when the vault is under 150% and can be liquidated.
    function isLiquidatable(address user) external view returns (bool) {
        uint256 debt = debtOf(user);
        return debt != 0 && vaults[user].collateral * oracle.price() < debt * MIN_RATIO;
    }

    /// @notice Dollars of WETH behind each EUSD in circulation, 18 decimals (1.6e18 = $1.60).
    function backing() external view returns (uint256) {
        uint256 supply = eusd.totalSupply();
        return supply == 0 ? type(uint256).max : (totalCollateral * oracle.price()) / supply;
    }

    // ---------------------------------------------------------------- internals

    function _repay(uint256 amount, bool all) private returns (uint256) {
        uint256 r = _drip();
        Vault storage v = vaults[msg.sender];
        uint256 debt = _debt(v.normDebt, r);
        if (all) amount = debt;
        if (amount == 0) revert ZeroAmount();
        if (amount > debt) revert NotEnough(amount, debt);
        uint256 dNorm;
        if (amount == debt) {
            dNorm = v.normDebt;
        } else {
            dNorm = (amount * RAY) / r; // rounded down: never removes more debt than was paid
            uint256 left = _debt(v.normDebt - dNorm, r);
            if (left < MIN_DEBT) revert DustDebt(left);
        }
        v.normDebt -= dNorm;
        totalNormDebt -= dNorm;
        emit Repaid(msg.sender, amount);
        eusd.burn(msg.sender, amount);
        return amount;
    }

    /// @dev Update the index and pay the new fees (plus any flash-mint fees the token sent here)
    ///      to the savings vault. Fees are rounded down and debts up, so EUSD in circulation can
    ///      never be more than the debt behind it (checked by the invariant tests).
    function _drip() private returns (uint256 r) {
        r = rate;
        uint256 fees = 0;
        uint256 dt = block.timestamp - lastDrip;
        if (dt != 0) {
            uint256 newRate = _accrue(r, dt);
            fees = (totalNormDebt * (newRate - r)) / RAY;
            rate = newRate;
            lastDrip = block.timestamp;
            r = newRate;
        }
        ISavingsVault s = savings;
        if (address(s) == address(0)) return r; // no debt can exist before savings is connected
        uint256 held = eusd.balanceOf(address(this)); // flash-mint fees (and any EUSD sent here)
        // slither-disable-next-line incorrect-equality (zero checks, not balance comparisons)
        if (fees == 0 && held == 0) return r;
        emit Dripped(r, fees, held);
        if (fees != 0) eusd.mint(address(s), fees);
        if (held != 0) IERC20(address(eusd)).safeTransfer(address(s), held);
        s.notifyReward(fees + held);
    }

    /// @dev index × fee^seconds, with exponentiation by squaring (RAY maths, rounded down).
    // slither-disable-next-line weak-prng,divide-before-multiply,incorrect-equality (dt % 2 picks a bit of the exponent; RAY maths divides after every product by design)
    function _accrue(uint256 r, uint256 dt) private view returns (uint256) {
        if (dt == 0) return r;
        uint256 x = stabilityFee;
        uint256 z = dt % 2 != 0 ? x : RAY;
        for (dt /= 2; dt != 0; dt /= 2) {
            x = (x * x) / RAY;
            if (dt % 2 != 0) z = (z * x) / RAY;
        }
        return (r * z) / RAY;
    }

    function _debt(uint256 normDebt, uint256 r) private pure returns (uint256) {
        return Math.ceilDiv(normDebt * r, RAY);
    }

    /// @dev `cv` is collateral × price (value with 36 decimals); the ratio comes out with 18.
    function _ratio(uint256 cv, uint256 debt) private pure returns (uint256) {
        return debt == 0 ? type(uint256).max : cv / debt;
    }

    function _requireHealthy(uint256 collateral, uint256 debt, uint256 px) private pure {
        uint256 cv = collateral * px;
        if (cv < debt * MIN_RATIO) revert Unhealthy(_ratio(cv, debt));
    }
}
