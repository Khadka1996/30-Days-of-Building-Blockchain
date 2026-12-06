// SPDX-License-Identifier: MIT OR Apache-2.0
pragma solidity 0.8.24;

// Test-only attacker: lint naming and empty catch blocks are fine here.
// solhint-disable immutable-vars-naming, no-empty-blocks

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IERC3156FlashBorrower} from "@openzeppelin/contracts/interfaces/IERC3156FlashBorrower.sol";
import {IERC3156FlashLender} from "@openzeppelin/contracts/interfaces/IERC3156FlashLender.sol";

interface IPairLike {
    function swapExactIn(IERC20 tokenIn, uint256 amountIn, uint256 minOut, address to) external returns (uint256);
    function reserve0() external view returns (uint256);
    function reserve1() external view returns (uint256);
}

interface IEngineLike {
    function liquidate(address user, uint256 amount) external returns (uint256);
    function mint(uint256 amount) external;
    function deposit(uint256 amount) external;
}

/// @notice ATTACKER (test only): flash-mint millions of EUSD, dump it into the pool so the pool
///         says ETH is worth far more, and try to use that moment against the protocol. Records
///         what it saw, then undoes the swap and repays.
contract AmmManipulator is IERC3156FlashBorrower {
    IERC20 public immutable eusd;
    IERC20 public immutable weth;
    IPairLike public immutable pair;
    IEngineLike public immutable engine;

    uint256 public poolEthPriceDuring; // EUSD per WETH in the pool while pumped (18 decimals)
    bool public liquidateWorked;
    bool public mintWorked;

    constructor(IERC20 eusd_, IERC20 weth_, IPairLike pair_, IEngineLike engine_) {
        eusd = eusd_;
        weth = weth_;
        pair = pair_;
        engine = engine_;
    }

    /// @notice Lock WETH in a vault of our own, so we can try to mint against a fake price.
    function openVault(uint256 amount) external {
        weth.approve(address(engine), amount);
        engine.deposit(amount);
    }

    function attack(uint256 amount, address victim) external {
        IERC3156FlashLender(address(eusd)).flashLoan(this, address(eusd), amount, abi.encode(victim));
    }

    function onFlashLoan(address, address, uint256 amount, uint256 fee, bytes calldata data)
        external
        returns (bytes32)
    {
        address victim = abi.decode(data, (address));
        eusd.approve(address(pair), type(uint256).max);
        weth.approve(address(pair), type(uint256).max);
        uint256 got = pair.swapExactIn(eusd, amount, 0, address(this));
        poolEthPriceDuring = (pair.reserve0() * 1e18) / pair.reserve1();
        // Try to profit from the fake price: liquidate a victim, or borrow 5,000 EUSD against our
        // 1 WETH (fine if ETH really were $50,000; at the real $2,000 the limit is 1,333).
        try engine.liquidate(victim, 1e18) {
            liquidateWorked = true;
        } catch {}
        try engine.mint(5_000e18) {
            mintWorked = true;
        } catch {}
        pair.swapExactIn(weth, got, 0, address(this));
        eusd.approve(address(eusd), amount + fee);
        return keccak256("ERC3156FlashBorrower.onFlashLoan");
    }
}
