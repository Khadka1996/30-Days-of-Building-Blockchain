// SPDX-License-Identifier: MIT OR Apache-2.0
pragma solidity 0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {ERC4626} from "@openzeppelin/contracts/token/ERC20/extensions/ERC4626.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

/// @title SavingsVault — Savings EUSD (sEUSD), an ERC-4626 vault
/// @author Manish Khadka
/// @notice Deposit EUSD, get sEUSD shares. Every stability fee borrowers pay (and every flash-mint
///         fee) is paid into this vault, so each share is worth more EUSD over time. This is the
///         "EUSD savings rate": savers earn exactly what borrowers pay.
///
///         Day 20's protections, reused:
///         1. Virtual shares (`_decimalsOffset() = 6`) against the first-depositor inflation attack.
///         2. Own bookkeeping (`booked`): EUSD sent straight to the vault is ignored, so nobody
///            can move the share price with a donation.
///         3. Profit lock: new fees unlock in a straight line over 12 hours, so nobody can jump in
///            just before a big `drip()` and take fees that long-term savers waited for. The end
///            time is an amount-weighted average, so dust drips cannot hold real profit back.
///         The vault has no owner and no admin functions. Only the engine can report fees.
contract SavingsVault is ERC4626, ReentrancyGuard {
    uint256 public constant UNLOCK_TIME = 12 hours;

    /// @notice The CdpEngine, the only address that can report new fees.
    // solhint-disable-next-line immutable-vars-naming
    address public immutable engine;

    /// @notice EUSD that belongs to savers, as counted by the vault (not its token balance).
    uint256 public booked;
    /// @notice Fees still locked right after the last report, when that was, and when they will be
    ///         fully unlocked.
    uint256 public lockedAtReport;
    uint256 public lastReport;
    uint256 public unlockEnd;

    event RewardNotified(uint256 amount, uint256 locked, uint256 unlockEnd);

    error ZeroAddress();
    error OnlyEngine(address caller);
    error RewardNotReceived(uint256 balance, uint256 needed);
    error ZeroShares();
    error ZeroAmount();

    constructor(IERC20 eusd_, address engine_) ERC20("Savings EUSD", "sEUSD") ERC4626(eusd_) {
        if (address(eusd_) == address(0) || engine_ == address(0)) revert ZeroAddress();
        engine = engine_;
        lastReport = block.timestamp;
        unlockEnd = block.timestamp;
    }

    /// @notice The engine reports `amount` EUSD of new fees it has just sent here.
    function notifyReward(uint256 amount) external nonReentrant {
        if (msg.sender != engine) revert OnlyEngine(msg.sender);
        if (amount == 0) return;
        uint256 bal = IERC20(asset()).balanceOf(address(this));
        if (bal < booked + amount) revert RewardNotReceived(bal, booked + amount);
        uint256 locked = lockedProfit();
        uint256 remaining = unlockEnd > block.timestamp ? unlockEnd - block.timestamp : 0;
        // Amount-weighted average of the old remaining time and a full unlock, rounded up.
        remaining = (locked * remaining + amount * UNLOCK_TIME + locked + amount - 1) / (locked + amount);
        locked += amount;
        booked += amount;
        lockedAtReport = locked;
        lastReport = block.timestamp;
        unlockEnd = block.timestamp + remaining;
        emit RewardNotified(amount, locked, unlockEnd);
    }

    /// @notice Fees that have not unlocked yet (fall in a straight line to 0).
    function lockedProfit() public view returns (uint256) {
        if (block.timestamp >= unlockEnd) return 0;
        return (lockedAtReport * (unlockEnd - block.timestamp)) / (unlockEnd - lastReport);
    }

    /// @notice EUSD that belongs to the shareholders right now: booked minus still-locked fees.
    function totalAssets() public view override returns (uint256) {
        return booked - lockedProfit();
    }

    // ---------------------------------------------------------------- user functions

    function deposit(uint256 assets, address receiver) public override nonReentrant returns (uint256) {
        return super.deposit(assets, receiver);
    }

    function mint(uint256 shares, address receiver) public override nonReentrant returns (uint256) {
        return super.mint(shares, receiver);
    }

    function withdraw(uint256 assets, address receiver, address owner)
        public
        override
        nonReentrant
        returns (uint256)
    {
        return super.withdraw(assets, receiver, owner);
    }

    function redeem(uint256 shares, address receiver, address owner)
        public
        override
        nonReentrant
        returns (uint256)
    {
        return super.redeem(shares, receiver, owner);
    }

    // ---------------------------------------------------------------- internals

    function _decimalsOffset() internal pure override returns (uint8) {
        return 6;
    }

    // slither-disable-next-line dead-code (an override: OpenZeppelin's deposit/mint call it)
    function _deposit(address caller, address receiver, uint256 assets, uint256 shares) internal override {
        // slither-disable-next-line incorrect-equality (zero checks, not balance comparisons)
        if (assets == 0) revert ZeroAmount();
        // slither-disable-next-line incorrect-equality
        if (shares == 0) revert ZeroShares();
        booked += assets;
        super._deposit(caller, receiver, assets, shares);
    }

    // slither-disable-next-line dead-code (an override: OpenZeppelin's withdraw/redeem call it)
    function _withdraw(address caller, address receiver, address owner, uint256 assets, uint256 shares)
        internal
        override
    {
        // slither-disable-next-line incorrect-equality (zero checks, not balance comparisons)
        if (assets == 0 || shares == 0) revert ZeroAmount();
        booked -= assets;
        super._withdraw(caller, receiver, owner, assets, shares);
    }
}
