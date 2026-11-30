// SPDX-License-Identifier: MIT
// A full address as text with an Arbiscan link, so every value can be cross-checked (T21, T25).
import type { Address } from "viem";
import { zeroAddress } from "viem";
import { explorerAddress } from "../core/deployments";

export function AddressLink({ address }: { readonly address: Address }) {
  if (address === zeroAddress) return <span>none</span>;
  return (
    <span>
      <code>{address}</code>{" "}
      <a href={explorerAddress(address)} target="_blank" rel="noopener noreferrer">
        Arbiscan
      </a>
    </span>
  );
}
