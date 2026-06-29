// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";
import {TimeLockVault} from "../src/TimeLockVault.sol";

contract TimeLockVaultTest is Test {
    TimeLockVault vault;
    address alice = address(0xA11CE);

    // Mirror the contract's events so we can assert on them with vm.expectEmit.
    event Deposited(address indexed user, uint256 amount, uint256 unlockTime);
    event Withdrawn(address indexed user, uint256 amount);

    function setUp() public {
        vault = new TimeLockVault(1 hours);
        vm.deal(alice, 10 ether);
    }

    function test_DepositSetsBalanceAndLock() public {
        vm.prank(alice);
        vault.deposit{value: 1 ether}();

        assertEq(vault.balanceOf(alice), 1 ether);
        assertEq(vault.unlockTimeOf(alice), block.timestamp + 1 hours);
        assertEq(vault.timeLeft(alice), 1 hours);
    }

    function test_RevertWhen_DepositZero() public {
        vm.prank(alice);
        vm.expectRevert(TimeLockVault.ZeroDeposit.selector);
        vault.deposit{value: 0}();
    }

    function test_RevertWhen_WithdrawBeforeUnlock() public {
        vm.prank(alice);
        vault.deposit{value: 1 ether}();

        uint256 unlock = block.timestamp + 1 hours;
        vm.prank(alice);
        vm.expectRevert(
            abi.encodeWithSelector(TimeLockVault.EarlyWithdrawal.selector, unlock, block.timestamp)
        );
        vault.withdraw(1 ether);
    }

    function test_RevertWhen_WithdrawTooMuch() public {
        vm.prank(alice);
        vault.deposit{value: 1 ether}();
        vm.warp(block.timestamp + 1 hours + 1);

        vm.prank(alice);
        vm.expectRevert(
            abi.encodeWithSelector(TimeLockVault.InsufficientBalance.selector, 2 ether, 1 ether)
        );
        vault.withdraw(2 ether);
    }

    function test_WithdrawAfterUnlock() public {
        vm.prank(alice);
        vault.deposit{value: 1 ether}();
        vm.warp(block.timestamp + 1 hours + 1);

        uint256 before = alice.balance;
        vm.prank(alice);
        vault.withdraw(1 ether);

        assertEq(vault.balanceOf(alice), 0);
        assertEq(alice.balance, before + 1 ether);
    }

    /// @dev The subtle case: a second deposit re-locks the *entire* balance
    ///      (including the first deposit) until now + lockDuration.
    function test_SecondDepositExtendsLockOverEntireBalance() public {
        vm.prank(alice);
        vault.deposit{value: 1 ether}();
        uint256 firstUnlock = vault.unlockTimeOf(alice);

        vm.warp(block.timestamp + 30 minutes);
        vm.prank(alice);
        vault.deposit{value: 1 ether}();

        assertEq(vault.balanceOf(alice), 2 ether);
        assertEq(vault.unlockTimeOf(alice), block.timestamp + 1 hours);
        assertGt(vault.unlockTimeOf(alice), firstUnlock); // lock pushed later
    }

    function test_PartialWithdrawLeavesRemainder() public {
        vm.prank(alice);
        vault.deposit{value: 1 ether}();
        vm.warp(block.timestamp + 1 hours + 1);

        uint256 before = alice.balance;
        vm.prank(alice);
        vault.withdraw(0.4 ether);
        assertEq(vault.balanceOf(alice), 0.6 ether);
        assertEq(alice.balance, before + 0.4 ether);

        // The remainder stays withdrawable (lock already expired).
        vm.prank(alice);
        vault.withdraw(0.6 ether);
        assertEq(vault.balanceOf(alice), 0);
    }

    function test_TimeLeftIsZeroAfterUnlock() public {
        vm.prank(alice);
        vault.deposit{value: 1 ether}();
        vm.warp(block.timestamp + 1 hours + 1);
        assertEq(vault.timeLeft(alice), 0);
    }

    function test_DepositEmitsEvent() public {
        uint256 expectedUnlock = block.timestamp + 1 hours;
        vm.expectEmit(true, false, false, true, address(vault));
        emit Deposited(alice, 1 ether, expectedUnlock);

        vm.prank(alice);
        vault.deposit{value: 1 ether}();
    }

    function test_WithdrawEmitsEvent() public {
        vm.prank(alice);
        vault.deposit{value: 1 ether}();
        vm.warp(block.timestamp + 1 hours + 1);

        vm.expectEmit(true, false, false, true, address(vault));
        emit Withdrawn(alice, 1 ether);

        vm.prank(alice);
        vault.withdraw(1 ether);
    }
}
