// SPDX-License-Identifier: MIT OR Apache-2.0
pragma solidity 0.8.24;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {ERC20Permit} from "@openzeppelin/contracts/token/ERC20/extensions/ERC20Permit.sol";
import {ERC20FlashMint} from "@openzeppelin/contracts/token/ERC20/extensions/ERC20FlashMint.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";

/// @title EverestDollar (EUSD) — the Himal Protocol stablecoin
/// @author Manish Khadka
/// @notice 1 EUSD aims to be worth 1 US dollar. Every EUSD is minted by the CdpEngine against
///         locked WETH (or as stability fees owed to savers) and burned when debt is repaid.
///
///         EUSD can also be FLASH-MINTED (ERC-3156): anyone can mint up to 10 million EUSD for the
///         length of one transaction, as long as it comes back with a 0.05% fee. This is what lets
///         a liquidator with no money of its own close unsafe vaults (see FlashLiquidator).
/// @dev    The engine deploys this token in its own constructor, so the engine is the only minter,
///         forever. Flash fees go to the engine, which passes them on to the savings vault.
contract EverestDollar is ERC20, ERC20Permit, ERC20FlashMint {
    /// @notice 0.05% fee on flash mints, in basis points.
    uint256 public constant FLASH_FEE_BPS = 5;
    /// @notice The most EUSD one flash mint can create. Caps the damage of any unknown bug.
    uint256 public constant MAX_FLASH = 10_000_000e18;

    /// @notice The only address allowed to mint and burn: the CdpEngine that deployed this token.
    // solhint-disable-next-line immutable-vars-naming
    address public immutable engine;

    error OnlyEngine(address caller);

    constructor() ERC20("Everest Dollar", "EUSD") ERC20Permit("Everest Dollar") {
        engine = msg.sender;
    }

    modifier onlyEngine() {
        if (msg.sender != engine) revert OnlyEngine(msg.sender);
        _;
    }

    /// @notice Create new EUSD: for a vault owner who took on the same debt, or fees for savers.
    function mint(address to, uint256 amount) external onlyEngine {
        _mint(to, amount);
    }

    /// @notice Destroy EUSD when debt is repaid. The engine only burns from the caller of
    ///         repay(), liquidate() or coverBadDebt(), never from a third party.
    function burn(address from, uint256 amount) external onlyEngine {
        _burn(from, amount);
    }

    /// @inheritdoc ERC20FlashMint
    function maxFlashLoan(address token) public view override returns (uint256) {
        return token == address(this) ? MAX_FLASH : 0;
    }

    /// @dev Rounded up, so even a 1-wei flash mint is not free.
    function _flashFee(address, uint256 value) internal pure override returns (uint256) {
        return Math.ceilDiv(value * FLASH_FEE_BPS, 10_000);
    }

    function _flashFeeReceiver() internal view override returns (address) {
        return engine;
    }
}
