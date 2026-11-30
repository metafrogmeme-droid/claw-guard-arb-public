// SPDX-License-Identifier: MIT
// Written with AI help. Prototype. Not audited.
pragma solidity 0.8.39;

import {IClawGuard} from "./IClawGuard.sol";
import {IPerpVenue} from "./IPerpVenue.sol";
import {IPolicyEngine} from "./IPolicyEngine.sol";
import {TransferLib} from "./TransferLib.sol";

/// @dev The one ERC-20 metadata call `setToken` makes.
interface ITokenDecimals {
    function decimals() external view returns (uint8);
}
import {
    Context,
    DayState,
    Kind,
    Limits,
    MarketRule,
    Order,
    Outcome,
    QUOTE_DECIMALS,
    ReasonCode,
    SIZE_DECIMALS,
    TokenRule,
    Transfer
} from "./ClawGuardTypes.sol";

/// @title ClawGuard
/// @notice One guard per owner. Holds the owner's rules and a test-token vault; the agent can only
///         propose. Not upgradeable, accepts no ETH (no receive or fallback), no delegatecall.
/// @dev Checks-effects-interactions on every path, plus a transient-storage reentrancy lock on every
///      function that calls out. The engine is owner-chosen, but the guard does not take its word for
///      everything (docs/AUDIT.md R1, R2, R11; owner decision U11): it refuses an answer that is not a
///      valid (outcome, reason) pair or an order value that is not its own (EngineFault), applies pause
///      and expiry itself, and refuses to count past the daily cap or the daily count (EngineFault).
///      Owner decision U16 (docs/AUDIT.md N1): an answer that lets a proposal through (Allowed, or
///      NeedsOwnerOk for an order) must also pass the guard's own copy of every per-proposal rule:
///      market listed, max size, per-order cap, leverage and, on propose, the owner-OK hold for orders;
///      token listed, receiver listed and per-transfer cap for transfers. Otherwise EngineFault, and
///      the call changes nothing. The engine still chooses the reason when it blocks. Review F2: the
///      same applies to a zero size, limit price or leverage, and to a zero transfer amount.
///      Owner decision U12 (docs/AUDIT.md R3, R4, R6, R9): at most MAX_HELD_ORDERS orders wait for the
///      owner at once; a held order from a replaced agent key can only be rejected; only 6-decimal
///      tokens can be listed; ownership can be given up only while the guard is paused.
///      Owner decision U17 (docs/THREAT_MODEL.md T31): the constructor and setLimits refuse limits that do
///      not fit together (a 0 cap, count or leverage; a per-order cap above the daily cap; an expiry that
///      is not in the future). Owner decision U25 (docs/AUDIT.md Z1, Z2): both receipts of a held order carry
///      the hash of the order as proposed, and the agent key is never a listed receiver.
contract ClawGuard is IClawGuard {
    uint256 private constant SIZE_UNIT = 10 ** SIZE_DECIMALS;

    /// @notice The exact value `renounceOwnership` needs.
    bytes32 public constant RENOUNCE_CONFIRMATION = keccak256("I understand the guard will have no owner");

    /// @notice How many orders can wait for the owner's OK at once (docs/AUDIT.md R3).
    uint256 public constant MAX_HELD_ORDERS = 10;

    struct DayCounter {
        uint64 day;
        uint128 spent;
        uint32 count;
    }

    struct Pending {
        Order order;
        address agent;
    }

    address public owner;
    address public pendingOwner;
    address public agent;
    address public guardian;
    address public engine;
    address public venue;
    bool public paused;
    uint256 public nextId;
    /// @notice Orders waiting for the owner's OK now (at most MAX_HELD_ORDERS).
    uint256 public heldCount;
    mapping(address receiver => bool listed) public isReceiver;
    mapping(uint256 id => bool held) public isPending;

    Limits private _limits;
    DayCounter private _counter;
    mapping(bytes32 name => MarketRule rule) private _markets;
    mapping(address tokenAddress => TokenRule rule) private _tokens;
    mapping(uint256 id => Pending held) private _pending;

    bool private transient _locked;

    modifier onlyOwner() {
        if (msg.sender != owner) revert NotOwner();
        _;
    }

    modifier onlyAgent() {
        if (msg.sender != agent) revert NotAgent();
        _;
    }

    modifier nonReentrant() {
        if (_locked) revert Reentrancy();
        _locked = true;
        _;
        _locked = false;
    }

    constructor(address owner_, address agent_, address guardian_, address engine_, Limits memory limits_) {
        if (owner_ == address(0) || agent_ == address(0) || guardian_ == address(0)) revert ZeroAddress();
        if (agent_ == owner_ || agent_ == guardian_) revert AgentIsPrivileged();
        if (engine_.code.length == 0) revert NotAContract(engine_);
        _checkLimits(limits_);
        owner = owner_;
        agent = agent_;
        guardian = guardian_;
        engine = engine_;
        _limits = limits_;
        emit OwnershipTransferred(address(0), owner_);
        emit AgentSet(address(0), agent_);
        emit GuardianSet(address(0), guardian_);
        emit EngineSet(address(0), engine_);
        emit LimitsSet(limits_);
    }

    // ================================================================== agent

    /// @inheritdoc IClawGuard
    // slither-disable-next-line incorrect-equality,timestamp -- enum comparison on the engine answer; the UTC day and expiry use block.timestamp by design (docs/AUDIT.md S1, S2)
    function proposeOrder(Order calldata order)
        external
        onlyAgent
        nonReentrant
        returns (uint256 id, Outcome outcome, ReasonCode reason)
    {
        if (venue == address(0)) revert VenueNotSet();
        uint256 notional;
        (outcome, reason, notional) =
            IPolicyEngine(engine).checkOrder(order, _markets[order.market], _limits, _context());
        (outcome, reason) = _vetOrderAnswer(order, outcome, reason, notional, false);
        if (outcome == Outcome.NeedsOwnerOk && heldCount >= MAX_HELD_ORDERS) revert TooManyHeld();

        id = nextId++;
        if (outcome == Outcome.Allowed) {
            _record(notional);
        } else if (outcome == Outcome.NeedsOwnerOk) {
            _pending[id] = Pending({order: order, agent: msg.sender});
            isPending[id] = true;
            ++heldCount;
        }
        emit Decision(
            id, msg.sender, Kind.Order, outcome, reason, keccak256(abi.encode(order)), uint64(block.timestamp)
        );

        if (outcome == Outcome.Allowed) IPerpVenue(venue).submitOrder(id, order);
    }

    /// @inheritdoc IClawGuard
    // slither-disable-next-line incorrect-equality,timestamp -- enum comparison on the engine answer; the UTC day and expiry use block.timestamp by design (docs/AUDIT.md S1, S2)
    function proposeTransfer(Transfer calldata transfer)
        external
        onlyAgent
        nonReentrant
        returns (uint256 id, Outcome outcome, ReasonCode reason)
    {
        (outcome, reason) = IPolicyEngine(engine)
            .checkTransfer(transfer, _tokens[transfer.token], isReceiver[transfer.to], _limits, _context());
        if (!_validPair(outcome, reason, false)) revert EngineFault();
        if (outcome == Outcome.Allowed) _transferFloor(transfer);
        (outcome, reason) = _pauseAndExpiry(outcome, reason);

        id = nextId++;
        if (outcome == Outcome.Allowed) _record(transfer.amount);
        emit Decision(
            id, msg.sender, Kind.Transfer, outcome, reason, keccak256(abi.encode(transfer)), uint64(block.timestamp)
        );

        if (outcome == Outcome.Allowed) TransferLib.transferOrRevert(transfer.token, transfer.to, transfer.amount);
    }

    // ================================================================== owner: held orders

    /// @inheritdoc IClawGuard
    // slither-disable-next-line incorrect-equality,timestamp -- enum comparison on the engine answer; the UTC day and expiry use block.timestamp by design (docs/AUDIT.md S1, S2)
    function approvePending(uint256 id) external onlyOwner nonReentrant returns (Outcome outcome, ReasonCode reason) {
        if (!isPending[id]) revert NotPending(id);
        if (venue == address(0)) revert VenueNotSet();
        Pending memory held = _pending[id];
        // Proposed by an agent key the owner has since replaced: reject only (docs/AUDIT.md R4).
        if (held.agent != agent) revert HeldByFormerAgent(id);
        delete _pending[id];
        isPending[id] = false;
        --heldCount;

        // This call is the owner's OK; every other rule is checked again as of now. A separate copy with the
        // agent's request cleared (review Z1): assigning `held.order` would only alias it, and the receipt and
        // the venue must get the order exactly as it was proposed and held.
        Order memory recheck = Order({
            market: held.order.market,
            isBuy: held.order.isBuy,
            size: held.order.size,
            limitPrice: held.order.limitPrice,
            leverage: held.order.leverage,
            ownerOkRequested: false
        });
        uint256 notional;
        (outcome, reason, notional) =
            IPolicyEngine(engine).checkOrder(recheck, _markets[recheck.market], _limits, _context());
        (outcome, reason) = _vetOrderAnswer(recheck, outcome, reason, notional, true);
        if (outcome == Outcome.NeedsOwnerOk) (outcome, reason) = (Outcome.Allowed, ReasonCode.OK);

        if (outcome == Outcome.Allowed) _record(notional);
        emit Decision(
            id, held.agent, Kind.Order, outcome, reason, keccak256(abi.encode(held.order)), uint64(block.timestamp)
        );

        if (outcome == Outcome.Allowed) IPerpVenue(venue).submitOrder(id, held.order);
    }

    /// @inheritdoc IClawGuard
    function rejectPending(uint256 id) external onlyOwner {
        if (!isPending[id]) revert NotPending(id);
        Pending memory held = _pending[id];
        delete _pending[id];
        isPending[id] = false;
        --heldCount;
        emit Decision(
            id,
            held.agent,
            Kind.Order,
            Outcome.Blocked,
            ReasonCode.NEEDS_OWNER_OK,
            keccak256(abi.encode(held.order)),
            uint64(block.timestamp)
        );
        emit PendingRejected(id);
    }

    // ================================================================== owner: rules and setup

    /// @inheritdoc IClawGuard
    function setLimits(Limits calldata limits_) external onlyOwner {
        _checkLimits(limits_);
        _limits = limits_;
        emit LimitsSet(limits_);
    }

    function setMarket(bytes32 name, MarketRule calldata rule) external onlyOwner {
        _markets[name] = rule;
        emit MarketSet(name, rule);
    }

    function setToken(address tokenAddress, TokenRule calldata rule) external onlyOwner {
        // The daily cap is one budget in quote units for orders and transfers alike, so a listed token
        // must be a contract with the same 6 decimals (docs/AUDIT.md R6). Taking a token off the list needs
        // no check, so even a token whose code is gone can always be unlisted (review Y1).
        if (rule.listed) {
            if (tokenAddress.code.length == 0) revert NotAContract(tokenAddress);
            if (_decimals(tokenAddress) != QUOTE_DECIMALS) revert TokenNotSixDecimals(tokenAddress);
        }
        _tokens[tokenAddress] = rule;
        emit TokenSet(tokenAddress, rule);
    }

    function setReceiver(address receiver, bool listed) external onlyOwner {
        if (receiver == address(0)) revert ZeroAddress();
        // The agent may never pay itself (review Z2). Taking an address off the list needs no check.
        if (listed && receiver == agent) revert AgentIsReceiver(receiver);
        isReceiver[receiver] = listed;
        emit ReceiverSet(receiver, listed);
    }

    function setEngine(address engine_) external onlyOwner {
        if (engine_.code.length == 0) revert NotAContract(engine_);
        emit EngineSet(engine, engine_);
        engine = engine_;
    }

    function setVenue(address venue_) external onlyOwner {
        if (venue_.code.length == 0) revert NotAContract(venue_);
        emit VenueSet(venue, venue_);
        venue = venue_;
    }

    function setAgent(address agent_) external onlyOwner {
        if (agent_ == address(0)) revert ZeroAddress();
        if (agent_ == owner || agent_ == guardian || agent_ == pendingOwner) revert AgentIsPrivileged();
        if (isReceiver[agent_]) revert AgentIsReceiver(agent_); // review Z2: unlist it first
        emit AgentSet(agent, agent_);
        agent = agent_;
    }

    function setGuardian(address guardian_) external onlyOwner {
        if (guardian_ == address(0)) revert ZeroAddress();
        if (guardian_ == agent) revert AgentIsPrivileged();
        emit GuardianSet(guardian, guardian_);
        guardian = guardian_;
    }

    /// @notice The owner can always take funds out of the vault.
    function withdraw(address tokenAddress, address to, uint256 amount) external onlyOwner nonReentrant {
        if (to == address(0)) revert ZeroAddress();
        emit Withdrawn(tokenAddress, to, amount);
        TransferLib.transferOrRevert(tokenAddress, to, amount);
    }

    // ================================================================== pause

    function pause() external {
        if (msg.sender != guardian && msg.sender != owner) revert NotGuardianOrOwner();
        if (!paused) {
            paused = true;
            emit Paused(msg.sender);
        }
    }

    function unpause() external onlyOwner {
        if (paused) {
            paused = false;
            emit Unpaused(msg.sender);
        }
    }

    // ================================================================== ownership (two-step)

    /// @notice Step 1: name the next owner (address(0) cancels). The current owner stays owner.
    function transferOwnership(address newOwner) external onlyOwner {
        if (newOwner == agent) revert AgentIsPrivileged();
        pendingOwner = newOwner;
        emit OwnershipTransferStarted(owner, newOwner);
    }

    /// @notice Step 2: the named address accepts.
    function acceptOwnership() external {
        if (msg.sender != pendingOwner || msg.sender == address(0)) revert NotPendingOwner();
        if (msg.sender == agent) revert AgentIsPrivileged();
        emit OwnershipTransferred(owner, msg.sender);
        owner = msg.sender;
        pendingOwner = address(0);
    }

    function renounceOwnership(bytes32 confirm) external onlyOwner {
        if (confirm != RENOUNCE_CONFIRMATION) revert RenounceNotConfirmed();
        // Only a paused guard can lose its owner: nobody could pause it, change its rules or empty
        // the vault afterwards, so the agent must already be stopped (docs/AUDIT.md R9).
        if (!paused) revert NotPaused();
        emit OwnershipTransferred(owner, address(0));
        owner = address(0);
        pendingOwner = address(0);
    }

    // ================================================================== views

    function limits() external view returns (Limits memory) {
        return _limits;
    }

    function market(bytes32 name) external view returns (MarketRule memory) {
        return _markets[name];
    }

    function token(address tokenAddress) external view returns (TokenRule memory) {
        return _tokens[tokenAddress];
    }

    // slither-disable-next-line timestamp -- the UTC day counters use block.timestamp by design (docs/AUDIT.md S2)
    function today() public view returns (DayState memory) {
        DayCounter memory c = _counter;
        if (c.day != _currentDay()) return DayState({spent: 0, count: 0});
        return DayState({spent: c.spent, count: c.count});
    }

    function pendingOrder(uint256 id) external view returns (Order memory) {
        if (!isPending[id]) revert NotPending(id);
        return _pending[id].order;
    }

    // ================================================================== internals

    function _context() private view returns (Context memory) {
        return Context({paused: paused, timestamp: uint64(block.timestamp), today: today()});
    }

    /// @dev Count an allowed proposal against today's counters. Refuses (EngineFault) if the engine
    ///      allowed something past the daily count or the daily cap. Together with the guard's own order
    ///      value (`_vetOrderAnswer`), the daily-cap and daily-count invariants never depend on the engine.
    // slither-disable-next-line timestamp -- the UTC day counters use block.timestamp by design (docs/AUDIT.md S2)
    function _record(uint256 spend) private {
        DayState memory d = today();
        if (d.count >= _limits.maxOrdersPerDay) revert EngineFault();
        uint256 spent = uint256(d.spent) + spend;
        if (spent > _limits.dailyCap) revert EngineFault();
        // casting to uint128 cannot truncate: spent <= dailyCap, which is a uint128
        // forge-lint: disable-next-line(unsafe-typecast)
        _counter = DayCounter({day: _currentDay(), spent: uint128(spent), count: d.count + 1});
    }

    /// @dev An order answer the guard can stand behind: a valid pair, the guard's own order value, and
    ///      pause and expiry applied by the guard itself (docs/AUDIT.md R1, R2, R11).
    /// @param ownerOk true on `approvePending`: the call is the owner's OK, so the hold rule is skipped.
    // slither-disable-next-line timestamp -- comparisons on the engine answer, which slither sees as timestamp-derived (docs/AUDIT.md S2)
    function _vetOrderAnswer(Order memory order, Outcome outcome, ReasonCode reason, uint256 notional, bool ownerOk)
        private
        view
        returns (Outcome, ReasonCode)
    {
        if (!_validPair(outcome, reason, true)) revert EngineFault();
        if (notional != _orderValue(order.size, order.limitPrice)) revert EngineFault();
        if (outcome != Outcome.Blocked) _orderFloor(order, outcome, notional, ownerOk);
        return _pauseAndExpiry(outcome, reason);
    }

    /// @dev The guard's own copy of the per-order rules (owner decision U16, docs/AUDIT.md N1). Runs
    ///      only on an answer that lets the order through; any rule it breaks means the engine is wrong.
    // slither-disable-next-line incorrect-equality,timestamp -- enum comparison and comparisons on the engine answer, which slither sees as timestamp-derived (docs/AUDIT.md S1, S2)
    function _orderFloor(Order memory order, Outcome outcome, uint256 notional, bool ownerOk) private view {
        // Review F2: a proposal no conforming engine accepts (PolicyEngineSol reverts InvalidProposal).
        if (order.size == 0 || order.limitPrice == 0 || order.leverage == 0) revert EngineFault();
        MarketRule memory m = _markets[order.market];
        Limits memory l = _limits;
        if (!m.listed || order.size > m.maxSize || order.leverage > l.maxLeverage || notional > l.maxOrderNotional) {
            revert EngineFault();
        }
        if (!ownerOk && outcome == Outcome.Allowed && (order.ownerOkRequested || notional > l.confirmAbove)) {
            revert EngineFault();
        }
    }

    /// @dev The guard's own copy of the per-transfer rules (owner decision U16, docs/AUDIT.md N1). Runs
    ///      only on an Allowed answer.
    function _transferFloor(Transfer calldata transfer) private view {
        if (transfer.amount == 0) revert EngineFault(); // review F2
        TokenRule memory t = _tokens[transfer.token];
        if (!t.listed || !isReceiver[transfer.to] || transfer.amount > t.maxPerTransfer) revert EngineFault();
    }

    /// @dev Allowed only with OK; NeedsOwnerOk only with NEEDS_OWNER_OK and only for orders; Blocked
    ///      only with a rule's code. Anything else would write a receipt the decoder cannot word.
    // slither-disable-next-line incorrect-equality,timestamp -- enum comparisons on the engine answer (docs/AUDIT.md S1, S2)
    function _validPair(Outcome outcome, ReasonCode reason, bool isOrder) private pure returns (bool) {
        if (outcome == Outcome.Allowed) return reason == ReasonCode.OK;
        if (outcome == Outcome.NeedsOwnerOk) return isOrder && reason == ReasonCode.NEEDS_OWNER_OK;
        return reason != ReasonCode.OK && reason != ReasonCode.NEEDS_OWNER_OK;
    }

    /// @dev The guard's own pause and expiry, first in the documented rule order, whatever the engine
    ///      said. A conforming engine already answers the same; invalid input has reverted before this.
    // slither-disable-next-line timestamp -- the rules expiry uses block.timestamp by design (docs/AUDIT.md S2)
    function _pauseAndExpiry(Outcome outcome, ReasonCode reason) private view returns (Outcome, ReasonCode) {
        if (paused) return (Outcome.Blocked, ReasonCode.PAUSED);
        // The expiry is defined on block time; the sequencer can shift it only within protocol bounds (T15).
        // forge-lint: disable-next-line(block-timestamp)
        if (block.timestamp > _limits.expiresAt) return (Outcome.Blocked, ReasonCode.RULES_EXPIRED);
        return (outcome, reason);
    }

    /// @dev size × limit price in quote units, rounded up: the same formula as both engines.
    function _orderValue(uint256 size, uint256 price) private pure returns (uint256) {
        uint256 product = size * price;
        return product / SIZE_UNIT + (product % SIZE_UNIT == 0 ? 0 : 1);
    }

    /// @dev The token's decimals, or type(uint256).max when the call reverts. Return data that does not decode as
    ///      a uint8 makes setToken revert instead (review N7); either way the token is not listed.
    function _decimals(address tokenAddress) private view returns (uint256) {
        try ITokenDecimals(tokenAddress).decimals() returns (uint8 d) {
            return d;
        } catch {
            return type(uint256).max;
        }
    }

    /// @dev Owner decision U17 (docs/THREAT_MODEL.md T31): the limits must fit together, first failure wins.
    ///      Runs before anything is stored or emitted, in the constructor and in setLimits. The confirm
    ///      threshold is left to the owner (0 holds every order; at or above the per-order cap only flagged
    ///      orders are held). Per-token and per-market caps are set elsewhere and are not compared here.
    // slither-disable-next-line timestamp -- the rules expiry is defined on block.timestamp by design (docs/AUDIT.md S2)
    function _checkLimits(Limits memory l) private view {
        if (l.maxOrderNotional == 0) revert LimitIsZero("maxOrderNotional");
        if (l.dailyCap == 0) revert LimitIsZero("dailyCap");
        if (l.maxOrdersPerDay == 0) revert LimitIsZero("maxOrdersPerDay");
        if (l.maxLeverage == 0) revert LimitIsZero("maxLeverage");
        if (l.maxOrderNotional > l.dailyCap) revert OrderCapAboveDailyCap(l.maxOrderNotional, l.dailyCap);
        // The expiry is defined on block time; the sequencer can shift it only within protocol bounds (T15).
        // forge-lint: disable-next-line(block-timestamp)
        if (l.expiresAt <= block.timestamp) revert ExpiryNotInFuture(l.expiresAt, uint64(block.timestamp));
    }

    function _currentDay() private view returns (uint64) {
        return uint64(block.timestamp / 1 days);
    }
}
