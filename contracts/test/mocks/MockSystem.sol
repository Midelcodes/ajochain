// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import {ISystemContract} from "@reactive/src/interfaces/ISystemContract.sol";

/// @notice Stand-in for the Reactive system contract, etched at 0x8888...8888 in tests.
///         Records subscriptions and queued callbacks so tests can play the network's role.
contract MockSystem {
    uint256 internal constant REACTIVE_IGNORE = 0xa65f96fc951c35ead38878e0f0b7a3c744a6f5ccc1476b313353ce31712313ad;

    struct Callback {
        uint256 chainId;
        address recipient;
        uint64 gasLimit;
        bytes payload;
    }

    Callback[] internal _callbacks;
    mapping(bytes32 => bool) public active;
    bool public failSubscriptions;

    function setFailSubscriptions(bool fail) external {
        failSubscriptions = fail;
    }

    function subscribe(uint256 chainId, address origin, uint256 t0, uint256 t1, uint256 t2, uint256 t3) external {
        require(!failSubscriptions, "MockSystem: subscriptions disabled");
        active[_key(msg.sender, chainId, origin, t0, t1, t2, t3)] = true;
    }

    function unsubscribe(uint256 chainId, address origin, uint256 t0, uint256 t1, uint256 t2, uint256 t3) external {
        require(!failSubscriptions, "MockSystem: subscriptions disabled");
        active[_key(msg.sender, chainId, origin, t0, t1, t2, t3)] = false;
    }

    function requestCallbackV_1_0(ISystemContract.CallbackConfiguration_V_1_0 memory config) external {
        _callbacks.push(Callback(config.chainId, config.recipient, config.gasLimit, config.payload));
    }

    function debt(address) external pure returns (uint256) {
        return 0;
    }

    /// @notice True if `rc` subscribed to (chainId, origin, topic0) with the other topics ignored.
    function isSubscribed(address rc, uint256 chainId, address origin, uint256 topic0) external view returns (bool) {
        return active[_key(rc, chainId, origin, topic0, REACTIVE_IGNORE, REACTIVE_IGNORE, REACTIVE_IGNORE)];
    }

    function callbackCount() external view returns (uint256) {
        return _callbacks.length;
    }

    function callbackAt(uint256 i) external view returns (Callback memory) {
        return _callbacks[i];
    }

    receive() external payable {}

    function _key(address rc, uint256 chainId, address origin, uint256 t0, uint256 t1, uint256 t2, uint256 t3)
        internal
        pure
        returns (bytes32)
    {
        return keccak256(abi.encode(rc, chainId, origin, t0, t1, t2, t3));
    }
}
