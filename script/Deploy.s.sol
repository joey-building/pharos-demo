// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Script, console2} from "forge-std/Script.sol";
import {TimeLockVault} from "../src/TimeLockVault.sol";

/// @notice Deploys TimeLockVault with a 1-hour lock so the demo's
///         early-withdraw revert is deterministic within the run window.
contract Deploy is Script {
    function run() external returns (TimeLockVault vault) {
        uint256 lockDuration = vm.envOr("LOCK_DURATION", uint256(1 hours));

        vm.startBroadcast();
        vault = new TimeLockVault(lockDuration);
        vm.stopBroadcast();

        console2.log("TimeLockVault deployed at:", address(vault));
        console2.log("lockDuration (s):", lockDuration);
    }
}
