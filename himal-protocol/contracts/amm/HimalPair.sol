// SPDX-License-Identifier: MIT OR Apache-2.0
pragma solidity 0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";

/// @title HimalPair — a constant-product pool (x × y = k) for EUSD/WETH
/// @author Manish Khadka
/// @notice Day 17's AMM, made simpler to call: liquidity providers add both tokens and get LP
///         shares; traders swap one token for the other and pay a 0.3% fee that stays in the
///         pool (so LP shares grow). Liquidators use it to turn seized WETH back into EUSD.
/// @dev    - Reserves are the pool's own books, not its token balances: a donation cannot move the price.
///         - The first 1,000 LP shares are locked forever (dead address), so the pool can never be
///           emptied back to a state where one LP share is worth a fortune (Uniswap v2's fix).
///         - Every user function has a slippage limit (`min…`) and the pool is never used as a
///           price oracle by the protocol: its spot price can be pushed around inside one transaction.
contract HimalPair is ERC20, ReentrancyGuard {
    using SafeERC20 for IERC20;

    uint256 public constant FEE_BPS = 30; // 0.3%
    uint256 public constant MINIMUM_LIQUIDITY = 1_000;
    address private constant DEAD = 0x000000000000000000000000000000000000dEaD;

    // solhint-disable immutable-vars-naming
    IERC20 public immutable token0;
    IERC20 public immutable token1;
    // solhint-enable immutable-vars-naming

    uint256 public reserve0;
    uint256 public reserve1;

    event LiquidityAdded(address indexed provider, uint256 amount0, uint256 amount1, uint256 liquidity);
    event LiquidityRemoved(address indexed provider, uint256 amount0, uint256 amount1, uint256 liquidity);
    event Swapped(address indexed trader, address indexed tokenIn, uint256 amountIn, uint256 amountOut, address to);

    error ZeroAddress();
    error SameToken();
    error ZeroAmount();
    error WrongToken(address token);
    error TooLittleLiquidity(uint256 liquidity, uint256 minLiquidity);
    error TooLittleOut(uint256 out, uint256 minOut);
    error EmptyPool();

    constructor(IERC20 token0_, IERC20 token1_) ERC20("Himal EUSD-WETH LP", "HLP") {
        if (address(token0_) == address(0) || address(token1_) == address(0)) revert ZeroAddress();
        if (token0_ == token1_) revert SameToken();
        token0 = token0_;
        token1 = token1_;
    }

    /// @notice Add liquidity at the pool's current ratio. Takes at most the amounts given.
    function addLiquidity(uint256 amount0Max, uint256 amount1Max, uint256 minLiquidity, address to)
        external
        nonReentrant
        returns (uint256 amount0, uint256 amount1, uint256 liquidity)
    {
        if (amount0Max == 0 || amount1Max == 0) revert ZeroAmount();
        if (to == address(0)) revert ZeroAddress();
        uint256 r0 = reserve0;
        uint256 r1 = reserve1;
        uint256 supply = totalSupply();
        if (supply == 0) {
            (amount0, amount1) = (amount0Max, amount1Max);
            liquidity = Math.sqrt(amount0 * amount1);
            if (liquidity <= MINIMUM_LIQUIDITY) revert TooLittleLiquidity(liquidity, MINIMUM_LIQUIDITY + 1);
            liquidity -= MINIMUM_LIQUIDITY;
            _mint(DEAD, MINIMUM_LIQUIDITY);
        } else {
            // Use all of one side and the matching amount of the other (rounded up, for the pool).
            amount1 = Math.ceilDiv(amount0Max * r1, r0);
            if (amount1 <= amount1Max) {
                amount0 = amount0Max;
            } else {
                amount1 = amount1Max;
                amount0 = Math.ceilDiv(amount1Max * r0, r1);
            }
            liquidity = Math.min((amount0 * supply) / r0, (amount1 * supply) / r1);
        }
        if (liquidity == 0 || liquidity < minLiquidity) revert TooLittleLiquidity(liquidity, minLiquidity);
        reserve0 = r0 + amount0;
        reserve1 = r1 + amount1;
        _mint(to, liquidity);
        emit LiquidityAdded(msg.sender, amount0, amount1, liquidity);
        token0.safeTransferFrom(msg.sender, address(this), amount0);
        token1.safeTransferFrom(msg.sender, address(this), amount1);
    }

    /// @notice Burn LP shares for your part of both reserves (rounded down, for the pool).
    function removeLiquidity(uint256 liquidity, uint256 min0, uint256 min1, address to)
        external
        nonReentrant
        returns (uint256 amount0, uint256 amount1)
    {
        if (liquidity == 0) revert ZeroAmount();
        if (to == address(0)) revert ZeroAddress();
        uint256 supply = totalSupply();
        amount0 = (liquidity * reserve0) / supply;
        amount1 = (liquidity * reserve1) / supply;
        if (amount0 < min0) revert TooLittleOut(amount0, min0);
        if (amount1 < min1) revert TooLittleOut(amount1, min1);
        _burn(msg.sender, liquidity);
        reserve0 -= amount0;
        reserve1 -= amount1;
        emit LiquidityRemoved(msg.sender, amount0, amount1, liquidity);
        token0.safeTransfer(to, amount0);
        token1.safeTransfer(to, amount1);
    }

    /// @notice Swap exactly `amountIn` of `tokenIn` for at least `minOut` of the other token.
    function swapExactIn(IERC20 tokenIn, uint256 amountIn, uint256 minOut, address to)
        external
        nonReentrant
        returns (uint256 amountOut)
    {
        if (amountIn == 0) revert ZeroAmount();
        if (to == address(0)) revert ZeroAddress();
        bool zeroForOne = tokenIn == token0;
        if (!zeroForOne && tokenIn != token1) revert WrongToken(address(tokenIn));
        (uint256 rIn, uint256 rOut) = zeroForOne ? (reserve0, reserve1) : (reserve1, reserve0);
        amountOut = getAmountOut(amountIn, rIn, rOut);
        if (amountOut == 0 || amountOut < minOut) revert TooLittleOut(amountOut, minOut);
        if (zeroForOne) {
            reserve0 = rIn + amountIn;
            reserve1 = rOut - amountOut;
        } else {
            reserve1 = rIn + amountIn;
            reserve0 = rOut - amountOut;
        }
        emit Swapped(msg.sender, address(tokenIn), amountIn, amountOut, to);
        tokenIn.safeTransferFrom(msg.sender, address(this), amountIn);
        (zeroForOne ? token1 : token0).safeTransfer(to, amountOut);
    }

    /// @notice Output for an exact input after the 0.3% fee (rounded down, for the pool).
    function getAmountOut(uint256 amountIn, uint256 rIn, uint256 rOut) public pure returns (uint256) {
        if (rIn == 0 || rOut == 0) revert EmptyPool();
        uint256 inWithFee = amountIn * (10_000 - FEE_BPS);
        return (inWithFee * rOut) / (rIn * 10_000 + inWithFee);
    }

    /// @notice Quote for swapping `amountIn` of `tokenIn` right now.
    function quote(IERC20 tokenIn, uint256 amountIn) external view returns (uint256) {
        if (tokenIn == token0) return getAmountOut(amountIn, reserve0, reserve1);
        if (tokenIn == token1) return getAmountOut(amountIn, reserve1, reserve0);
        revert WrongToken(address(tokenIn));
    }

    /// @notice Spot price of token0 in token1 (18 decimals). For display only: NEVER use it as an oracle.
    function spotPrice0() external view returns (uint256) {
        if (reserve0 == 0) revert EmptyPool();
        return (reserve1 * 1e18) / reserve0;
    }
}
