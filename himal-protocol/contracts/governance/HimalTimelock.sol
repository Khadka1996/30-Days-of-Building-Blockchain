// SPDX-License-Identifier: MIT OR Apache-2.0
pragma solidity 0.8.24;

import {TimelockController} from "@openzeppelin/contracts/governance/TimelockController.sol";

/// @title HimalTimelock — every passed proposal waits here for 2 days
/// @notice Proposer: the HimalGovernor only. Executor: anyone, once the delay is over.
///         Cancellers: the Governor and the guardian multisig (so a malicious proposal that
///         somehow passed can be stopped). No admin: after deployment nobody can change the roles
///         except through a proposal that itself waits 2 days.
contract HimalTimelock is TimelockController {
    uint256 public constant DELAY = 2 days;

    constructor(address governor, address guardian)
        TimelockController(DELAY, _one(governor), _one(address(0)), address(0))
    {
        _grantRole(CANCELLER_ROLE, guardian);
    }

    function _one(address a) private pure returns (address[] memory list) {
        list = new address[](1);
        list[0] = a;
    }
}
