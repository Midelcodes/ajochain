// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {AbstractCallback} from "@reactive/src/base/AbstractCallback.sol";
import {IPayable} from "@reactive/src/interfaces/IPayable.sol";
import {IAjoEvents} from "./interfaces/IAjoEvents.sol";
import {AjoReputation} from "./AjoReputation.sol";

/// @title AjoCircle
/// @notice One chain's vault for a rotating savings circle (ajo / esusu / susu). It holds the collateral and
///         contributions of members whose home chain is this chain. It never decides anything on its own:
///         AjoReactive on Reactive Lasna counts payments across chains and sends `activate` and `settleRound`
///         callbacks through the Reactive callback proxy.
contract AjoCircle is IAjoEvents, AbstractCallback, ReentrancyGuard {
    using SafeERC20 for IERC20;

    enum Phase {
        Joining,
        Active,
        Completed
    }

    error InvalidConfig();
    error NotOwner();
    error NotJoining();
    error CircleFull();
    error AlreadyJoined();
    error HasDefaults(uint256 count);
    error NotActive();
    error NotMember();
    error AlreadyContributed();
    error DeadlinePassed(uint256 deadline);
    error RoundAhead(uint256 round, uint256 currentRound);
    error LengthMismatch();

    event CircleActivated(uint256 indexed circleId, address[] order, uint256 firstDeadline);
    event JoinRefunded(uint256 indexed circleId, address indexed member, uint256 amount);
    event DefaultCovered(uint256 indexed circleId, uint256 indexed round, address indexed member, uint256 amount);
    event DefaulterFlagged(uint256 indexed circleId, uint256 indexed round, address indexed member);
    event ReputationFlagFailed(uint256 indexed circleId, uint256 indexed round, address indexed member);
    event PotPaid(
        uint256 indexed circleId, uint256 indexed round, address indexed recipient, uint256 amount, uint256 chainId
    );
    event RoundRepeatIgnored(uint256 indexed circleId, uint256 indexed round);
    event CollateralRefunded(uint256 indexed circleId, address indexed member, uint256 amount);
    event CircleCompleted(uint256 indexed circleId);
    event EthWithdrawn(address indexed to, uint256 amount);

    /// @notice Deployer. Can only withdraw this vault's native ETH fee float (see `withdrawEth`).
    address public immutable owner;
    /// @notice Token used for collateral, contributions and payouts (MockUSDC on testnets).
    IERC20 public immutable token;
    /// @notice This chain's shared default record.
    AjoReputation public immutable reputation;
    /// @notice Circle identifier, shared by every vault of the circle and by AjoReactive.
    uint256 public immutable circleId;
    /// @notice Amount each member pays per round.
    uint256 public immutable contribution;
    /// @notice Amount each member locks at join.
    uint256 public immutable collateral;
    /// @notice Members in the whole circle, across all chains.
    uint256 public immutable totalMembers;

    /// @notice Lifecycle phase of the circle as seen by this vault.
    Phase public phase;
    /// @notice Round currently accepting contributions.
    uint256 public currentRound;
    /// @notice Contributions for `currentRound` are refused after this timestamp.
    uint256 public roundDeadline;

    address[] internal _joiners;
    address[] internal _order;
    address[] internal _localMembers;

    /// @notice True once the address has called `join` on this vault.
    mapping(address => bool) public hasJoined;
    /// @notice True for members of the payout order whose home chain is this chain.
    mapping(address => bool) public isLocalMember;
    /// @notice Collateral still held for each member.
    mapping(address => uint256) public collateralOf;
    /// @notice round => member => paid on this chain.
    mapping(uint256 => mapping(address => bool)) public hasContributed;
    /// @notice round => this chain's pot for the round.
    mapping(uint256 => uint256) public potOf;
    /// @notice round => already settled (repeat guard).
    mapping(uint256 => bool) public roundSettled;

    /// @param callbackProxy Reactive callback proxy on this chain.
    /// @param reactive AjoReactive address on Lasna, the only accepted callback sender.
    constructor(
        IPayable callbackProxy,
        address reactive,
        IERC20 token_,
        AjoReputation reputation_,
        uint256 circleId_,
        uint256 contribution_,
        uint256 collateral_,
        uint256 totalMembers_
    ) payable AbstractCallback(callbackProxy, reactive) {
        if (circleId_ == 0 || contribution_ == 0 || totalMembers_ < 2) revert InvalidConfig();
        owner = msg.sender;
        token = token_;
        reputation = reputation_;
        circleId = circleId_;
        contribution = contribution_;
        collateral = collateral_;
        totalMembers = totalMembers_;
    }

    // ---------------------------------------------------------------- members

    /// @notice Locks `collateral` and asks to join. The payout position is decided on Lasna by arrival order.
    /// @dev Requires a prior token approval. Joiners left out of the final order are refunded in `activate`.
    function join() external nonReentrant {
        if (phase != Phase.Joining) revert NotJoining();
        if (_joiners.length >= totalMembers) revert CircleFull();
        if (hasJoined[msg.sender]) revert AlreadyJoined();
        uint256 record = reputation.defaults(msg.sender);
        if (record != 0) revert HasDefaults(record);

        hasJoined[msg.sender] = true;
        _joiners.push(msg.sender);
        collateralOf[msg.sender] = collateral;
        emit MemberJoined(circleId, msg.sender, block.chainid);

        token.safeTransferFrom(msg.sender, address(this), collateral);
    }

    /// @notice Pays this round's contribution. Refused after `roundDeadline`.
    function contribute() external nonReentrant {
        if (phase != Phase.Active) revert NotActive();
        if (!isLocalMember[msg.sender]) revert NotMember();
        uint256 round = currentRound;
        if (hasContributed[round][msg.sender]) revert AlreadyContributed();
        // Timestamps by design (Base has 200 ms blocks); validator skew is seconds, the grace period is 20 s.
        // forge-lint: disable-next-line(block-timestamp)
        if (block.timestamp > roundDeadline) revert DeadlinePassed(roundDeadline);

        hasContributed[round][msg.sender] = true;
        potOf[round] += contribution;
        emit Contributed(circleId, round, msg.sender, contribution);

        token.safeTransferFrom(msg.sender, address(this), contribution);
    }

    // -------------------------------------------------------------- callbacks

    /// @notice Callback from AjoReactive: the roster is full, start round 0.
    /// @dev A repeat (phase no longer Joining) is ignored. Local joiners not in `order_` with this chain as home
    ///      (a late extra joiner, or someone who joined on two chains) get their collateral back.
    /// @param rvm_ AjoReactive address, injected by Reactive Network over the zero placeholder.
    function activate(address rvm_, address[] calldata order_, uint256[] calldata homeChainIds_, uint256 firstDeadline_)
        external
        onlyServiceProvider
        onlyCallbackSender(rvm_)
        nonReentrant
    {
        if (phase != Phase.Joining) return;
        if (order_.length != homeChainIds_.length) revert LengthMismatch();

        for (uint256 i; i < order_.length; ++i) {
            address member = order_[i];
            _order.push(member);
            if (homeChainIds_[i] == block.chainid && hasJoined[member]) {
                isLocalMember[member] = true;
                _localMembers.push(member);
            }
        }
        phase = Phase.Active;
        roundDeadline = firstDeadline_;
        emit CircleActivated(circleId, order_, firstDeadline_);

        for (uint256 i; i < _joiners.length; ++i) {
            address joiner = _joiners[i];
            if (!isLocalMember[joiner]) _refundCollateral(joiner, true);
        }
    }

    /// @notice Callback from AjoReactive: close `round_`, cover local defaults from collateral, flag every
    ///         defaulter, pay this chain's pot to `recipient_`, and on the final round refund remaining collateral.
    /// @dev Rounds already settled are ignored; a round ahead of `currentRound` reverts so a missed callback is
    ///      visible on-chain. A defaulter who is not local is only flagged. A local defaulter's collateral is taken
    ///      only if this vault agrees they did not pay this round.
    /// @param rvm_ AjoReactive address, injected by Reactive Network over the zero placeholder.
    function settleRound(
        address rvm_,
        uint256 round_,
        address recipient_,
        address[] calldata defaulters_,
        uint256 nextDeadline_,
        bool isFinal_
    ) external onlyServiceProvider onlyCallbackSender(rvm_) nonReentrant {
        if (roundSettled[round_] || round_ < currentRound) {
            emit RoundRepeatIgnored(circleId, round_);
            return;
        }
        if (phase != Phase.Active) revert NotActive();
        if (round_ > currentRound) revert RoundAhead(round_, currentRound);

        roundSettled[round_] = true;
        for (uint256 i; i < defaulters_.length; ++i) {
            _handleDefaulter(round_, defaulters_[i]);
        }

        uint256 pot = potOf[round_];
        currentRound = round_ + 1;
        roundDeadline = nextDeadline_;
        if (isFinal_) phase = Phase.Completed;

        emit PotPaid(circleId, round_, recipient_, pot, block.chainid);
        if (pot > 0) token.safeTransfer(recipient_, pot);

        if (isFinal_) {
            for (uint256 i; i < _localMembers.length; ++i) {
                _refundCollateral(_localMembers[i], false);
            }
            emit CircleCompleted(circleId);
        }
    }

    // ------------------------------------------------------------- operations

    /// @notice Pays this vault's outstanding debt to the callback proxy from its own ETH balance.
    ///         Anyone may call it; it only spends this vault's ETH on this vault's proxy debt.
    function coverDebt() external {
        _coverDebt();
    }

    /// @notice Withdraws native ETH (the callback-fee float) to the owner.
    /// @dev Native ETH only. It cannot move mUSDC, contributions or member collateral: those leave the vault
    ///      only through pot payouts and collateral refunds.
    function withdrawEth(uint256 amount) external {
        if (msg.sender != owner) revert NotOwner();
        emit EthWithdrawn(owner, amount);
        _pay(payable(owner), amount);
    }

    // ------------------------------------------------------------------ views

    /// @notice Snapshot for dashboards and scripts.
    function getState()
        external
        view
        returns (Phase phase_, uint256 round, uint256 deadline, uint256 joinedCount, uint256 memberCount)
    {
        return (phase, currentRound, roundDeadline, _joiners.length, _order.length);
    }

    /// @notice Global payout order: `members()[i]` receives the pot in round i. Empty until activation.
    function members() external view returns (address[] memory) {
        return _order;
    }

    /// @notice Everyone who called `join` on this vault, in order.
    function getJoiners() external view returns (address[] memory) {
        return _joiners;
    }

    /// @notice Members of the payout order whose home chain is this chain.
    function getLocalMembers() external view returns (address[] memory) {
        return _localMembers;
    }

    // --------------------------------------------------------------- internal

    function _handleDefaulter(uint256 round, address member) internal {
        if (isLocalMember[member] && !hasContributed[round][member]) {
            uint256 held = collateralOf[member];
            uint256 taken = held < contribution ? held : contribution;
            if (taken > 0) {
                collateralOf[member] = held - taken;
                potOf[round] += taken;
                emit DefaultCovered(circleId, round, member, taken);
            }
        }
        try reputation.flag(member) {
            emit DefaulterFlagged(circleId, round, member);
        } catch {
            emit ReputationFlagFailed(circleId, round, member);
        }
    }

    function _refundCollateral(address member, bool isJoinRefund) internal {
        uint256 amount = collateralOf[member];
        if (amount == 0) return;
        collateralOf[member] = 0;
        if (isJoinRefund) emit JoinRefunded(circleId, member, amount);
        else emit CollateralRefunded(circleId, member, amount);
        token.safeTransfer(member, amount);
    }
}
