// SPDX-License-Identifier: MIT OR Apache-2.0
pragma solidity 0.8.24;

/// @notice The Chainlink AggregatorV3 functions the oracle needs, plus the feed's circuit-breaker band.
interface IChainlinkFeed {
    function decimals() external view returns (uint8);
    function minAnswer() external view returns (int256);
    function maxAnswer() external view returns (int256);
    function latestRoundData()
        external
        view
        returns (uint80 roundId, int256 answer, uint256 startedAt, uint256 updatedAt, uint80 answeredInRound);
}

/// @title SafeOracle — the only place the protocol reads the ETH/USD price
/// @author Manish Khadka
/// @notice Wraps a Chainlink-style feed and refuses any price it cannot trust (Day 19's checks):
///         - fresh: at most 1 hour old, not from the future;
///         - from a finished round;
///         - strictly inside the feed's [minAnswer, maxAnswer] band (a clamped feed lies in a crash).
///         It NEVER reads the price from the protocol's own AMM pool: a pool's spot price can be
///         moved by anyone with a flash loan for one transaction (tested in Attacks.test.js).
/// @dev    The feed is fixed forever. Governance cannot swap it: changing the oracle is the
///         fastest way to steal every vault, so it is not a parameter.
contract SafeOracle {
    uint256 public constant MAX_PRICE_AGE = 1 hours;

    // solhint-disable immutable-vars-naming
    IChainlinkFeed public immutable feed;
    int256 private immutable _feedMin;
    int256 private immutable _feedMax;
    uint256 private immutable _scale;
    // solhint-enable immutable-vars-naming

    error BadFeed();
    error PriceOutOfBounds(int256 answer);
    error StalePrice(uint256 updatedAt, uint256 nowTime);
    error IncompleteRound(uint80 roundId, uint80 answeredInRound);

    constructor(IChainlinkFeed feed_) {
        uint8 dec = feed_.decimals();
        int256 lo = feed_.minAnswer();
        int256 hi = feed_.maxAnswer();
        if (dec > 18 || lo < 0 || hi <= lo) revert BadFeed();
        feed = feed_;
        _feedMin = lo;
        _feedMax = hi;
        _scale = 10 ** (18 - dec);
    }

    /// @notice ETH/USD with 18 decimals, after every safety check. Reverts if the price is bad.
    function price() external view returns (uint256) {
        // slither-disable-next-line unused-return (startedAt is not needed)
        (uint80 roundId, int256 answer, , uint256 updatedAt, uint80 answeredInRound) = feed.latestRoundData();
        if (answer <= _feedMin || answer >= _feedMax) revert PriceOutOfBounds(answer);
        // solhint-disable-next-line not-rely-on-time
        if (updatedAt == 0 || updatedAt > block.timestamp || block.timestamp - updatedAt > MAX_PRICE_AGE) {
            revert StalePrice(updatedAt, block.timestamp); // solhint-disable-line not-rely-on-time
        }
        if (answeredInRound < roundId) revert IncompleteRound(roundId, answeredInRound);
        return uint256(answer) * _scale;
    }
}
