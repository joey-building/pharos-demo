// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

/// @title TimeLockVault
/// @notice A per-user time-locked vault for the native token (PHRS on Pharos).
///         Each depositor's funds are locked until their personal unlock time,
///         after which they can withdraw up to their deposited balance.
/// @dev    Reverts use custom errors so off-chain callers can decode the exact
///         reason (name + args) instead of receiving an opaque revert string.
contract TimeLockVault {
    /// @notice Lock duration applied to (the first) deposit, in seconds.
    uint256 public immutable lockDuration;

    /// @notice Locked balance per depositor.
    mapping(address => uint256) public balanceOf;

    /// @notice Absolute unix timestamp at which a depositor's funds unlock.
    mapping(address => uint256) public unlockTimeOf;

    event Deposited(address indexed user, uint256 amount, uint256 unlockTime);
    event Withdrawn(address indexed user, uint256 amount);

    /// @dev Sent value was zero.
    error ZeroDeposit();
    /// @dev Withdrawal attempted before the funds unlocked.
    error EarlyWithdrawal(uint256 unlockTime, uint256 nowTime);
    /// @dev Requested more than the caller's locked balance.
    error InsufficientBalance(uint256 requested, uint256 available);
    /// @dev Low-level native transfer failed.
    error TransferFailed();

    constructor(uint256 _lockDuration) {
        lockDuration = _lockDuration;
    }

    /// @notice Deposit native PHRS. Each deposit (re)sets the unlock time to
    ///         `now + lockDuration`, so a later deposit *extends* the lock over
    ///         the caller's entire balance, earlier funds included. The guard
    ///         ensures the unlock can only move later, never earlier.
    function deposit() external payable {
        if (msg.value == 0) revert ZeroDeposit();

        balanceOf[msg.sender] += msg.value;
        uint256 candidate = block.timestamp + lockDuration;
        if (candidate > unlockTimeOf[msg.sender]) {
            unlockTimeOf[msg.sender] = candidate;
        }

        emit Deposited(msg.sender, msg.value, unlockTimeOf[msg.sender]);
    }

    /// @notice Withdraw up to your locked balance, once the lock has expired.
    function withdraw(uint256 amount) external {
        uint256 unlock = unlockTimeOf[msg.sender];
        if (block.timestamp < unlock) {
            revert EarlyWithdrawal(unlock, block.timestamp);
        }

        uint256 bal = balanceOf[msg.sender];
        if (amount > bal) {
            revert InsufficientBalance(amount, bal);
        }

        balanceOf[msg.sender] = bal - amount;
        emit Withdrawn(msg.sender, amount);

        (bool ok, ) = msg.sender.call{value: amount}("");
        if (!ok) revert TransferFailed();
    }

    /// @notice Seconds remaining until `user`'s funds unlock (0 if unlocked).
    function timeLeft(address user) external view returns (uint256) {
        uint256 unlock = unlockTimeOf[user];
        if (block.timestamp >= unlock) return 0;
        return unlock - block.timestamp;
    }
}
