# OrbitEscrow

Agent-task escrow on Stellar's native 2-of-3 multisig. Built for Stellar Hacks: Full Orbit.

**Live demo (testnet): https://orbitescrow.vercel.app**

Paying an AI agent or freelancer per task usually means either paying upfront
and trusting delivery, or parking funds with a custodial platform. OrbitEscrow
uses a primitive Stellar already enforces at the network level instead:

1. The **buyer** creates a fresh escrow account funded with the task amount
   (plus the account reserve and a fee buffer).
2. The escrow account's signers are set to **buyer, worker/agent, arbiter** —
   each weight 1, all thresholds 2, master key weight 0. It is a 2-of-3
   multisig. No single party can move the funds, including the buyer who
   created the account.
3. **Release:** buyer + worker sign the payout to the worker.
   **Refund:** buyer + arbiter sign the repayment to the buyer.
   **Dispute:** the arbiter co-signs with either side, to the side they rule for.

Every step is a real Stellar transaction, verifiable on an explorer. There is
no escrow server holding keys and no smart contract to audit — the network
itself rejects a payout signed by only one party (`tx_bad_auth`), which the
proof script demonstrates before releasing.

## Run the web UI

```bash
npm install
npm run dev
```

Generate demo buyer/worker/arbiter parties (Friendbot-funded), create an
escrow, then release (buyer + worker), refund (buyer + arbiter), or try the
buyer-alone payout to watch the network reject it.

## Run the proof (Stellar testnet)

```bash
npm install
npm run prove
```

This creates/funds buyer, worker and arbiter testnet accounts via Friendbot,
then runs create → 2-of-3 setup → single-signer rejection → release, and a
second escrow through create → refund. Transaction hashes are printed and
written to `proof.json`. Keys are stored at `$ORBIT_KEYS` (default
`./.keys.json`, gitignored, mode 600) and never printed.

## Proven on testnet (27 Dec 2026)

See `proof.json` for full hashes and explorer links. Summary:

| Step | Tx hash |
| --- | --- |
| Create escrow 1 (13 XLM: 10 task + 2.5 reserve + 0.5 fees) | `56dd7b9b7b05c202ce9c8a3cfb6854ca182b370769e242e9e9b57c7ceafcebbe` |
| Set 2-of-3 signers, thresholds 2/2/2, master weight 0 | `897f1de2a778e00d4e3774f127937c82aff38ba13e6ce007c6f15234bc3bf5d7` |
| Single-signer payout attempt | rejected by network: `tx_bad_auth` |
| Release 10 XLM to worker (buyer + worker) | `8f437bcc202edc5bb3f7bbd7a11c2a891e91757203caa3a0670a2a1fae920a0c` |
| Create escrow 2 | `3d4ed67d5b0fbc6c72850a68e79bb7d6f020744d23635e0c964b8cfbd14cd673` |
| Set 2-of-3 signers | `a57660d0efc8ce61c1b227e423455cd767c835b71275af0ea452f85fafba0f0c` |
| Refund 10 XLM to buyer (buyer + arbiter) | `dbba5f90507bf3ce410156944f381f6ef7ad7114638ef6363b37cc77ba7af66c` |

## Honest scope — what is real, what is not

Real, on Stellar **testnet**: escrow creation, native multisig setup,
release, refund, and single-signer rejection, all as network transactions.

Not yet / not claimed:

- **Testnet only.** No mainnet deployment, no real funds, no custody service.
- The arbiter is a named account in this prototype; a production version needs
  an arbiter selection/reputation model, which is planned, not built.
- Amounts are native XLM. The asset is a parameter in the payout code, so a
  USDC trustline version is a small step, but it is **not** implemented or
  proven here.
- The 2.5 XLM account reserve stays in the escrow account after payout; it can
  be reclaimed by any two signers via account merge, not yet automated.
- Demo keys in the web UI are generated in-browser and stored in localStorage (testnet only).

## Layout

- `src/escrow.ts` — create escrow, payout (release/refund/dispute), account state
- `scripts/prove.ts` — end-to-end testnet proof, writes `proof.json`
- `src/App.tsx` — web UI over the same flows
