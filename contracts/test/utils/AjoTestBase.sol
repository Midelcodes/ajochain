// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import {Test, Vm} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IPayable} from "@reactive/src/interfaces/IPayable.sol";
import {IReactive} from "@reactive/src/interfaces/IReactive.sol";
import {AjoCircle} from "../../src/AjoCircle.sol";
import {AjoReactive} from "../../src/AjoReactive.sol";
import {AjoReputation} from "../../src/AjoReputation.sol";
import {MockUSDC} from "../../src/MockUSDC.sol";
import {MockSystem} from "../mocks/MockSystem.sol";

/// @notice Simulates Reactive Network in one EVM: Lasna, Base Sepolia and Unichain Sepolia are told apart with
///         vm.chainId. Vault logs are relayed to `react()` only when a matching subscription exists, and queued
///         callbacks are delivered through each chain's proxy with the requested gas limit and the reactive
///         contract's address written over the placeholder first argument.
abstract contract AjoTestBase is Test {
    uint256 internal constant LASNA = 5318007;
    uint256 internal constant BASE = 84532;
    uint256 internal constant UNI = 1301;
    address payable internal constant SYSTEM_ADDR = payable(0x8888888888888888888888888888888888888888);

    uint256 internal constant CIRCLE_ID = 1;
    uint256 internal constant CONTRIBUTION = 100e6;
    uint256 internal constant COLLATERAL = 300e6;
    uint256 internal constant MEMBERS = 4;
    uint256 internal constant ROUNDS = 4;
    uint256 internal constant ROUND_DURATION = 180;
    uint256 internal constant GRACE = 20;
    uint256 internal constant START_BALANCE = 1_000e6;
    uint256 internal constant VAULT_ETH = 0.1 ether;

    MockSystem internal system;
    AjoReactive internal reactive;
    MockUSDC internal baseToken;
    MockUSDC internal uniToken;
    AjoReputation internal baseRep;
    AjoReputation internal uniRep;
    AjoCircle internal baseVault;
    AjoCircle internal uniVault;

    address internal baseProxy = makeAddr("baseProxy");
    address internal uniProxy = makeAddr("uniProxy");
    address internal ada;
    address internal bola;
    address internal chidi;
    address internal dayo;

    mapping(address => uint256) internal homeOf;
    mapping(address => uint256) internal chainOfVault;
    mapping(bytes4 => uint256) internal maxGasUsed;
    uint256 internal callbackCursor;
    uint256 internal txNonce;

    receive() external payable {}

    function setUp() public virtual {
        vm.etch(SYSTEM_ADDR, address(new MockSystem()).code);
        system = MockSystem(SYSTEM_ADDR);

        vm.chainId(LASNA);
        reactive = new AjoReactive{value: 1 ether}();
        (baseToken, baseRep, baseVault) = _deployChain(BASE, CIRCLE_ID, MEMBERS);
        (uniToken, uniRep, uniVault) = _deployChain(UNI, CIRCLE_ID, MEMBERS);

        vm.chainId(LASNA);
        reactive.registerCircle(
            CIRCLE_ID, [BASE, UNI], [address(baseVault), address(uniVault)], MEMBERS, ROUND_DURATION, GRACE, ROUNDS
        );

        ada = _member("ada", BASE);
        bola = _member("bola", BASE);
        chidi = _member("chidi", UNI);
        dayo = _member("dayo", UNI);
        vm.recordLogs();
    }

    // ------------------------------------------------------------ deployment

    function _deployChain(uint256 chainId, uint256 circleId, uint256 members)
        internal
        returns (MockUSDC token, AjoReputation rep, AjoCircle vault)
    {
        vm.chainId(chainId);
        token = new MockUSDC();
        rep = new AjoReputation();
        vault = _deployVault(chainId, token, rep, circleId, members);
    }

    function _deployVault(uint256 chainId, MockUSDC token, AjoReputation rep, uint256 circleId, uint256 members)
        internal
        returns (AjoCircle vault)
    {
        vm.chainId(chainId);
        vault = new AjoCircle{value: VAULT_ETH}(
            IPayable(payable(_proxyOn(chainId))),
            address(reactive),
            IERC20(address(token)),
            rep,
            circleId,
            CONTRIBUTION,
            COLLATERAL,
            members
        );
        rep.addWriter(address(vault));
        chainOfVault[address(vault)] = chainId;
    }

    /// @dev Creates a funded member on `home` with an approval for that chain's circle-1 vault.
    function _member(string memory name, uint256 home) internal returns (address m) {
        m = makeAddr(name);
        homeOf[m] = home;
        _fund(m, home == BASE ? baseToken : uniToken, address(_vaultOn(home)));
    }

    function _fund(address m, MockUSDC token, address spender) internal {
        vm.startPrank(m);
        token.faucet();
        token.approve(spender, type(uint256).max);
        vm.stopPrank();
    }

    // ---------------------------------------------------------------- actors

    function _join(address m) internal {
        vm.chainId(homeOf[m]);
        vm.prank(m);
        _vaultOn(homeOf[m]).join();
        _sync();
    }

    function _pay(address m) internal {
        vm.chainId(homeOf[m]);
        vm.prank(m);
        _vaultOn(homeOf[m]).contribute();
        _sync();
    }

    function _joinAll() internal {
        _join(ada);
        _join(bola);
        _join(chidi);
        _join(dayo);
    }

    function _payAllExcept(address skip) internal {
        address[4] memory all = [ada, bola, chidi, dayo];
        for (uint256 i; i < all.length; ++i) {
            if (all[i] != skip) _pay(all[i]);
        }
    }

    // ------------------------------------------------------- network playback

    /// @dev Relays subscribed vault logs to Lasna, then delivers the callbacks they triggered.
    function _sync() internal {
        _relayLogs();
        _deliverCallbacks();
    }

    function _relayLogs() internal {
        Vm.Log[] memory logs = vm.getRecordedLogs();
        for (uint256 i; i < logs.length; ++i) {
            uint256 chainId = chainOfVault[logs[i].emitter];
            if (chainId == 0 || logs[i].topics.length == 0) continue;
            if (!system.isSubscribed(address(reactive), chainId, logs[i].emitter, uint256(logs[i].topics[0]))) continue;
            _react(_toRecord(chainId, logs[i]));
        }
    }

    function _deliverCallbacks() internal {
        uint256 count = system.callbackCount();
        for (; callbackCursor < count; ++callbackCursor) {
            MockSystem.Callback memory cb = system.callbackAt(callbackCursor);
            bytes memory payload = cb.payload;
            address rvm = address(reactive);
            bytes4 selector;
            assembly {
                mstore(add(payload, 36), rvm)
                selector := and(mload(add(payload, 32)), shl(224, 0xffffffff))
            }
            vm.chainId(cb.chainId);
            vm.prank(_proxyOn(cb.chainId));
            uint256 gasBefore = gasleft();
            (bool ok, bytes memory ret) = cb.recipient.call{gas: cb.gasLimit}(payload);
            uint256 used = gasBefore - gasleft();
            if (!ok) {
                assembly {
                    revert(add(ret, 32), mload(ret))
                }
            }
            if (used > maxGasUsed[selector]) maxGasUsed[selector] = used;
        }
    }

    /// @dev Sends one CRON10 tick if the reactive contract is subscribed, then delivers callbacks.
    function _tick() internal {
        if (!system.isSubscribed(address(reactive), LASNA, reactive.CRON_EMITTER(), reactive.CRON10_TOPIC0())) return;
        IReactive.LogRecord memory r;
        r.chainId = LASNA;
        r.contractAddress = reactive.CRON_EMITTER();
        r.topic0 = reactive.CRON10_TOPIC0();
        r.txHash = ++txNonce;
        _react(r);
        _deliverCallbacks();
    }

    function _react(IReactive.LogRecord memory r) internal {
        vm.chainId(LASNA);
        vm.prank(SYSTEM_ADDR);
        reactive.react(r);
    }

    function _toRecord(uint256 chainId, Vm.Log memory l) internal returns (IReactive.LogRecord memory r) {
        r.chainId = chainId;
        r.contractAddress = l.emitter;
        r.topic0 = uint256(l.topics[0]);
        if (l.topics.length > 1) r.topic1 = uint256(l.topics[1]);
        if (l.topics.length > 2) r.topic2 = uint256(l.topics[2]);
        if (l.topics.length > 3) r.topic3 = uint256(l.topics[3]);
        r.data = l.data;
        r.blockNumber = block.number;
        r.opCode = l.topics.length;
        r.txHash = uint256(keccak256(abi.encode("tx", ++txNonce)));
    }

    /// @dev A hand-made vault log, for feeding `react()` directly.
    function _record(uint256 chainId, address origin, uint256 topic0, uint256 t1, uint256 t2, uint256 t3)
        internal
        returns (IReactive.LogRecord memory r)
    {
        r.chainId = chainId;
        r.contractAddress = origin;
        r.topic0 = topic0;
        r.topic1 = t1;
        r.topic2 = t2;
        r.topic3 = t3;
        r.txHash = uint256(keccak256(abi.encode("manual", ++txNonce)));
    }

    // ---------------------------------------------------------------- lookups

    function _vaultOn(uint256 chainId) internal view returns (AjoCircle) {
        return chainId == BASE ? baseVault : uniVault;
    }

    function _proxyOn(uint256 chainId) internal view returns (address) {
        return chainId == BASE ? baseProxy : uniProxy;
    }

    function _deadline() internal view returns (uint256) {
        return reactive.getCircle(CIRCLE_ID).deadline;
    }

    /// @dev Member's mUSDC across both chains.
    function _total(address m) internal view returns (uint256) {
        return baseToken.balanceOf(m) + uniToken.balanceOf(m);
    }

    function _addr(address a) internal pure returns (uint256) {
        return uint256(uint160(a));
    }
}
