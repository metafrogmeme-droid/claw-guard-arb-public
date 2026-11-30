// SPDX-License-Identifier: MIT
// Shown when the connected wallet is on another chain than the guard: one button to switch.
interface Props {
  readonly chainId: number | undefined;
  readonly guardChainId: number;
  readonly guardChainName: string;
  readonly onSwitch: () => void;
}

export function NetworkPrompt({ chainId, guardChainId, guardChainName, onSwitch }: Props) {
  if (chainId === undefined || chainId === guardChainId) return null;
  return (
    <p role="alert">
      Your wallet is on chain {chainId}. This guard lives on {guardChainName}.{" "}
      <button type="button" onClick={onSwitch}>
        Switch to {guardChainName}
      </button>
    </p>
  );
}
