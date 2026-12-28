// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

/// @title META CAT weekly tournament on CORE
/// @notice Entry fees are held here. 80% of each week goes to up to 10 winners, 20% to the team wallet.
///         Scores are kept off chain, so the owner submits the winners. If that does not happen within
///         14 days of the week ending, every player can take their own money back.
contract MetaCatTournament {
    address public owner;
    address public quoteSigner; // signs the live "$3 in CORE" price; cannot move funds
    address public teamWallet;

    uint256 public constant MAX_QUOTE_LIFE = 5 minutes;
    uint256 public constant SETTLE_DELAY = 1 hours;
    uint256 public constant REFUND_AFTER = 14 days;

    struct Week { uint128 pool; uint32 entries; bool finalized; bool refunding; }
    mapping(uint256 => Week) public weekInfo;
    mapping(uint256 => mapping(address => uint256)) public paid;
    mapping(bytes32 => bool) public usedQuote;
    mapping(address => uint256) public claimable;

    event Entered(uint256 indexed week, address indexed player, uint256 amount, uint256 nonce);
    event Winner(uint256 indexed week, uint256 rank, address indexed player, uint256 amount);
    event Finalized(uint256 indexed week, uint256 pool, uint256 teamAmount);
    event Claimed(address indexed account, uint256 amount);
    event Refunded(uint256 indexed week, address indexed player, uint256 amount);
    event SignerChanged(address signer);

    modifier onlyOwner() { require(msg.sender == owner, "not owner"); _; }

    constructor(address signer, address team) {
        require(signer != address(0) && team != address(0), "zero address");
        owner = msg.sender; quoteSigner = signer; teamWallet = team;
    }

    /// Weeks start Monday 00:00 UTC and end Sunday 23:59:59 UTC.
    function currentWeek() public view returns (uint256) { return (block.timestamp + 3 days) / 7 days; }
    function weekEnd(uint256 week) public pure returns (uint256) { return (week + 1) * 7 days - 3 days; }

    function setSigner(address signer) external onlyOwner { require(signer != address(0), "zero address"); quoteSigner = signer; emit SignerChanged(signer); }

    function enter(uint256 week, uint256 amount, uint256 deadline, uint256 nonce, bytes calldata sig) external payable {
        require(week == currentWeek(), "wrong week");
        require(block.timestamp <= deadline, "quote expired");
        require(deadline <= block.timestamp + MAX_QUOTE_LIFE, "quote too long");
        require(amount > 0 && msg.value == amount, "wrong amount");
        bytes32 digest = keccak256(abi.encode(block.chainid, address(this), msg.sender, week, amount, deadline, nonce));
        require(!usedQuote[digest], "quote already used");
        require(_recover(digest, sig) == quoteSigner, "bad quote");
        usedQuote[digest] = true;
        Week storage w = weekInfo[week];
        w.pool += uint128(msg.value); w.entries += 1; paid[week][msg.sender] += msg.value;
        emit Entered(week, msg.sender, msg.value, nonce);
    }

    function finalize(uint256 week, address[] calldata winners) external onlyOwner {
        Week storage w = weekInfo[week];
        require(block.timestamp >= weekEnd(week) + SETTLE_DELAY, "week not over");
        require(!w.finalized && !w.refunding && block.timestamp < weekEnd(week) + REFUND_AFTER, "closed");
        uint256 n = winners.length;
        require(n > 0 && n <= 10 && w.pool > 0, "bad winners");
        uint8[10] memory share = [30, 20, 14, 8, 7, 6, 5, 4, 3, 3];
        uint256 total;
        for (uint256 i; i < n; i++) total += share[i];
        uint256 pool = w.pool;
        uint256 prize = pool * 80 / 100;
        uint256 given;
        w.finalized = true;
        for (uint256 i; i < n; i++) {
            require(paid[week][winners[i]] > 0, "winner did not enter");
            for (uint256 j; j < i; j++) require(winners[j] != winners[i], "duplicate winner");
            // with fewer than 10 winners the same ratios still hand out the whole 80%
            uint256 a = prize * share[i] / total;
            claimable[winners[i]] += a; given += a;
            emit Winner(week, i + 1, winners[i], a);
        }
        claimable[teamWallet] += pool - given;
        emit Finalized(week, pool, pool - given);
    }

    function claim() external {
        uint256 a = claimable[msg.sender];
        require(a > 0, "nothing to claim");
        claimable[msg.sender] = 0;
        (bool ok,) = msg.sender.call{value: a}("");
        require(ok, "transfer failed");
        emit Claimed(msg.sender, a);
    }

    function refund(uint256 week) external {
        Week storage w = weekInfo[week];
        require(!w.finalized && block.timestamp >= weekEnd(week) + REFUND_AFTER, "no refund");
        uint256 a = paid[week][msg.sender];
        require(a > 0, "nothing paid");
        w.refunding = true; paid[week][msg.sender] = 0;
        (bool ok,) = msg.sender.call{value: a}("");
        require(ok, "transfer failed");
        emit Refunded(week, msg.sender, a);
    }

    function _recover(bytes32 digest, bytes calldata sig) private pure returns (address) {
        require(sig.length == 65, "bad signature");
        bytes32 h = keccak256(abi.encodePacked("\x19Ethereum Signed Message:\n32", digest));
        return ecrecover(h, uint8(sig[64]), bytes32(sig[0:32]), bytes32(sig[32:64]));
    }
}
