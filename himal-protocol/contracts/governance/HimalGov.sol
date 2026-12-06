// SPDX-License-Identifier: MIT OR Apache-2.0
pragma solidity 0.8.24;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {ERC20Permit} from "@openzeppelin/contracts/token/ERC20/extensions/ERC20Permit.sol";
import {ERC20Votes} from "@openzeppelin/contracts/token/ERC20/extensions/ERC20Votes.sol";
import {Nonces} from "@openzeppelin/contracts/utils/Nonces.sol";

/// @title HimalGov (HGT) — the Himal Protocol governance token
/// @author Manish Khadka
/// @notice 10 million HGT, created once. Holders delegate their votes (to themselves or someone
///         else) and vote on proposals in the HimalGovernor.
/// @dev    ERC20Votes keeps a history of voting power per block. A proposal counts votes as they
///         were one block BEFORE it opened, so HGT bought, borrowed or flash-loaned afterwards
///         gives no votes on it (Attacks.test.js: the Beanstalk-style attack fails).
contract HimalGov is ERC20, ERC20Permit, ERC20Votes {
    uint256 public constant SUPPLY = 10_000_000e18;

    constructor(address treasury) ERC20("Himal Governance", "HGT") ERC20Permit("Himal Governance") {
        _mint(treasury, SUPPLY);
    }

    // The two functions below are overrides required by Solidity.

    function _update(address from, address to, uint256 value) internal override(ERC20, ERC20Votes) {
        super._update(from, to, value);
    }

    function nonces(address owner) public view override(ERC20Permit, Nonces) returns (uint256) {
        return super.nonces(owner);
    }
}
