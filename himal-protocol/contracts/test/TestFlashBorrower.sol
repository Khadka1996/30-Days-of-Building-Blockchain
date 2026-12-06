// SPDX-License-Identifier: MIT OR Apache-2.0
pragma solidity 0.8.24;

// solhint-disable immutable-vars-naming

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IERC3156FlashBorrower} from "@openzeppelin/contracts/interfaces/IERC3156FlashBorrower.sol";
import {IERC3156FlashLender} from "@openzeppelin/contracts/interfaces/IERC3156FlashLender.sol";

/// @notice Test helper: flash-mints EUSD, does nothing with it, and pays it back with the fee.
contract TestFlashBorrower is IERC3156FlashBorrower {
    address public immutable eusd;

    constructor(address eusd_) {
        eusd = eusd_;
    }

    function borrow(uint256 amount) external {
        IERC3156FlashLender(eusd).flashLoan(this, eusd, amount, "");
    }

    function onFlashLoan(address, address, uint256 amount, uint256 fee, bytes calldata)
        external
        returns (bytes32)
    {
        IERC20(eusd).approve(eusd, amount + fee);
        return keccak256("ERC3156FlashBorrower.onFlashLoan");
    }
}
