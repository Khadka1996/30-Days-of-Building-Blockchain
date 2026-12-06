// SPDX-License-Identifier: MIT OR Apache-2.0
pragma solidity 0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {IERC3156FlashBorrower} from "@openzeppelin/contracts/interfaces/IERC3156FlashBorrower.sol";
import {IERC3156FlashLender} from "@openzeppelin/contracts/interfaces/IERC3156FlashLender.sol";

interface IEngine {
    function liquidate(address user, uint256 amount) external returns (uint256 seized);
}

interface IPair {
    function swapExactIn(IERC20 tokenIn, uint256 amountIn, uint256 minOut, address to) external returns (uint256);
}

/// @title FlashLiquidator — close unsafe vaults with no money of your own
/// @author Manish Khadka
/// @notice In ONE transaction:
///         1. flash-mint the EUSD needed to repay the vault's debt (ERC-3156, 0.05% fee);
///         2. liquidate the vault and receive its WETH plus the 10% bonus;
///         3. sell that WETH for EUSD in the HimalPair pool;
///         4. pay back the flash mint + fee. Whatever EUSD is left is the profit, sent to the owner.
///         If any step does not work out (not enough profit, price moved), everything reverts and
///         nothing is lost except gas.
/// @dev    The callback checks BOTH who called it (only the EUSD token) and who started the loan
///         (only this contract). Without the second check, anyone could start a flash loan "for"
///         this contract with their own data and make it pay the fees (Attacks.test.js).
contract FlashLiquidator is IERC3156FlashBorrower, Ownable {
    using SafeERC20 for IERC20;

    bytes32 private constant CALLBACK_SUCCESS = keccak256("ERC3156FlashBorrower.onFlashLoan");

    // solhint-disable immutable-vars-naming
    IEngine public immutable engine;
    IERC20 public immutable eusd;
    IERC20 public immutable weth;
    IPair public immutable pair;
    // solhint-enable immutable-vars-naming

    event Liquidation(address indexed user, uint256 repaid, uint256 profit);

    error UntrustedLender(address caller);
    error UntrustedInitiator(address initiator);
    error NotEnoughProfit(uint256 profit, uint256 minProfit);

    constructor(IEngine engine_, IERC20 eusd_, IERC20 weth_, IPair pair_, address owner_) Ownable(owner_) {
        engine = engine_;
        eusd = eusd_;
        weth = weth_;
        pair = pair_;
    }

    /// @notice Liquidate `user` by repaying `repayAmount` of their debt with flash-minted EUSD.
    ///         Reverts unless the owner ends up with at least `minProfit` EUSD.
    function liquidate(address user, uint256 repayAmount, uint256 minProfit)
        external
        onlyOwner
        returns (uint256 profit)
    {
        uint256 before = eusd.balanceOf(address(this));
        // The lender is the fixed EUSD token; profit is measured after the loan on purpose.
        // OpenZeppelin's flashLoan reverts on failure, so its `true` return carries no information.
        // slither-disable-next-line reentrancy-balance,unused-return
        IERC3156FlashLender(address(eusd)).flashLoan(this, address(eusd), repayAmount, abi.encode(user));
        profit = eusd.balanceOf(address(this)) - before;
        if (profit < minProfit) revert NotEnoughProfit(profit, minProfit);
        // slither-disable-next-line reentrancy-events (the profit is only known after the loan)
        emit Liquidation(user, repayAmount, profit);
        eusd.safeTransfer(owner(), profit);
    }

    /// @inheritdoc IERC3156FlashBorrower
    function onFlashLoan(address initiator, address, uint256 amount, uint256 fee, bytes calldata data)
        external
        returns (bytes32)
    {
        if (msg.sender != address(eusd)) revert UntrustedLender(msg.sender);
        if (initiator != address(this)) revert UntrustedInitiator(initiator);
        address user = abi.decode(data, (address));

        uint256 seized = engine.liquidate(user, amount);
        weth.forceApprove(address(pair), seized);
        // The swap must return at least enough to repay the loan, or the whole thing reverts.
        // slither-disable-next-line unused-return (the minOut argument already enforces the result)
        pair.swapExactIn(weth, seized, amount + fee, address(this));

        eusd.forceApprove(address(eusd), amount + fee); // the token pulls back loan + fee
        return CALLBACK_SUCCESS;
    }
}
