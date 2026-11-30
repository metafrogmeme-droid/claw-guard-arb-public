// SPDX-License-Identifier: MIT
// Written with AI help. Prototype. Not audited.
pragma solidity 0.8.39;

import {
    DayState,
    Kind,
    Limits,
    MarketRule,
    Order,
    Outcome,
    ReasonCode,
    TokenRule,
    Transfer
} from "./ClawGuardTypes.sol";

/// @title Claw Guard
/// @notice A signing gate for one owner's AI trading agent. The agent only proposes; the owner's
///         rules (checked by a pure policy engine) decide; every decision emits a `Decision` receipt.
///         Roles: owner (two-step transfer), guardian (pause only), agent (propose only).
interface IClawGuard {
    // ------------------------------------------------------------------ receipts

    /// @notice One receipt per decision. A held order gets a second receipt when the owner
    ///         approves or rejects it (same id).
    /// @param payloadHash keccak256(abi.encode(order)) or keccak256(abi.encode(transfer)), of the proposal as the
    ///        agent sent it; both receipts of a held order carry the same hash
    event Decision(
        uint256 indexed id,
        address indexed agent,
        Kind kind,
        Outcome outcome,
        ReasonCode reasonCode,
        bytes32 payloadHash,
        uint64 ts
    );

    /// @notice The owner rejected a held order (its Decision receipt says Blocked, NEEDS_OWNER_OK).
    event PendingRejected(uint256 indexed id);

    // ------------------------------------------------------------------ admin events

    event LimitsSet(Limits limits);
    event MarketSet(bytes32 indexed market, MarketRule rule);
    event TokenSet(address indexed token, TokenRule rule);
    event ReceiverSet(address indexed receiver, bool listed);
    event EngineSet(address indexed previousEngine, address indexed newEngine);
    event VenueSet(address indexed previousVenue, address indexed newVenue);
    event AgentSet(address indexed previousAgent, address indexed newAgent);
    event GuardianSet(address indexed previousGuardian, address indexed newGuardian);
    event Paused(address indexed by);
    event Unpaused(address indexed by);
    event OwnershipTransferStarted(address indexed previousOwner, address indexed newOwner);
    event OwnershipTransferred(address indexed previousOwner, address indexed newOwner);
    event Withdrawn(address indexed token, address indexed to, uint256 amount);

    // ------------------------------------------------------------------ errors

    error NotOwner();
    error NotPendingOwner();
    error NotAgent();
    error NotGuardianOrOwner();
    error ZeroAddress();
    error NotAContract(address account);
    error VenueNotSet();
    error NotPending(uint256 id);
    error RenounceNotConfirmed();
    error Reentrancy();
    /// @notice The agent key may never also be the owner or the guardian.
    error AgentIsPrivileged();
    /// @notice The policy engine gave an answer the guard does not stand behind (docs/AUDIT.md R1, R2, R11).
    error EngineFault();
    /// @notice MAX_HELD_ORDERS orders already wait for the owner's OK; approve or reject some first.
    error TooManyHeld();
    /// @notice The held order came from an agent key the owner has since replaced: it can only be rejected.
    error HeldByFormerAgent(uint256 id);
    /// @notice Only tokens with 6 decimals (the quote unit of the daily cap) can be listed.
    error TokenNotSixDecimals(address token);
    /// @notice Giving up ownership needs a paused guard.
    error NotPaused();
    /// @notice A limit that would block every proposal is 0 (`limit` names it); pause stops the agent instead
    ///         (owner decision U17).
    error LimitIsZero(bytes32 limit);
    /// @notice The per-order cap is above the daily cap (owner decision U17).
    error OrderCapAboveDailyCap(uint256 maxOrderNotional, uint256 dailyCap);
    /// @notice The rules expiry is not after the current block time (owner decision U17).
    error ExpiryNotInFuture(uint64 expiresAt, uint64 blockTime);
    /// @notice The agent key may never also be a listed receiver, or it could pay itself (review Z2, owner decision U25).
    error AgentIsReceiver(address account);

    // ------------------------------------------------------------------ agent

    /// @notice Propose an order. Allowed: sent to the venue. Blocked: nothing but the receipt.
    ///         NeedsOwnerOk: held until the owner approves or rejects it.
    function proposeOrder(Order calldata order) external returns (uint256 id, Outcome outcome, ReasonCode reason);

    /// @notice Propose a transfer from the vault. Allowed: the vault sends it. Blocked: receipt only.
    function proposeTransfer(Transfer calldata transfer)
        external
        returns (uint256 id, Outcome outcome, ReasonCode reason);

    // ------------------------------------------------------------------ owner: held orders

    /// @notice Give the owner's OK to a held order. Every other rule is checked again now (cap,
    ///         count, expiry, pause, listing): the OK never overrides them. Either way the order
    ///         stops being held and a second receipt is written. Reverts with HeldByFormerAgent if
    ///         the order came from an agent key that has since been replaced (reject it instead).
    function approvePending(uint256 id) external returns (Outcome outcome, ReasonCode reason);

    /// @notice Reject a held order. Its second receipt says Blocked, NEEDS_OWNER_OK.
    function rejectPending(uint256 id) external;

    // ------------------------------------------------------------------ owner: rules and setup

    /// @notice Replace the global limits. They must fit together, first failure wins (owner decision U17):
    ///         no 0 per-order cap, daily cap, decisions per day or max leverage (LimitIsZero); the per-order
    ///         cap at most the daily cap (OrderCapAboveDailyCap); the expiry after the current block time
    ///         (ExpiryNotInFuture). The confirm threshold is the owner's choice: 0 holds every order, and at
    ///         or above the per-order cap only orders the agent flags are held. The constructor checks the same.
    function setLimits(Limits calldata newLimits) external;
    function setMarket(bytes32 name, MarketRule calldata rule) external;
    /// @notice Listing a token needs a contract with `decimals() == 6` (the quote unit of the shared daily cap).
    ///         Taking a token off the list needs no check (review Y1).
    function setToken(address tokenAddress, TokenRule calldata rule) external;
    /// @notice Listing the agent's own address is refused (AgentIsReceiver); taking any address off the list is not.
    function setReceiver(address receiver, bool listed) external;
    function setEngine(address newEngine) external;
    function setVenue(address newVenue) external;
    /// @notice The new agent may not be the owner, the guardian, the pending owner (AgentIsPrivileged) or a listed
    ///         receiver (AgentIsReceiver).
    function setAgent(address newAgent) external;
    function setGuardian(address newGuardian) external;
    function withdraw(address tokenAddress, address to, uint256 amount) external;

    // ------------------------------------------------------------------ pause

    /// @notice Guardian or owner.
    function pause() external;
    /// @notice Owner only.
    function unpause() external;

    // ------------------------------------------------------------------ ownership (two-step)

    function transferOwnership(address newOwner) external;
    function acceptOwnership() external;
    /// @notice Leaves the guard without an owner forever. `confirm` must equal RENOUNCE_CONFIRMATION,
    ///         and the guard must be paused (so the agent is stopped for good).
    function renounceOwnership(bytes32 confirm) external;

    // ------------------------------------------------------------------ views

    function owner() external view returns (address);
    function pendingOwner() external view returns (address);
    function agent() external view returns (address);
    function guardian() external view returns (address);
    function engine() external view returns (address);
    function venue() external view returns (address);
    function paused() external view returns (bool);
    function limits() external view returns (Limits memory);
    function market(bytes32 name) external view returns (MarketRule memory);
    function token(address tokenAddress) external view returns (TokenRule memory);
    function isReceiver(address receiver) external view returns (bool);
    /// @notice Today's counters (zero on a new UTC day).
    function today() external view returns (DayState memory);
    function isPending(uint256 id) external view returns (bool);
    function pendingOrder(uint256 id) external view returns (Order memory);
    function nextId() external view returns (uint256);
    /// @notice Orders waiting for the owner's OK now.
    function heldCount() external view returns (uint256);
}
