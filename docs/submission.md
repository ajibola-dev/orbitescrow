# Stellar Hacks: Full Orbit — submission text

**Project name:** OrbitEscrow

**Tagline:** Agent-task escrow on Stellar's native 2-of-3 multisig — no custodian, no smart contract.

**Description:**

Paying an AI agent or freelancer per task usually means paying upfront and
trusting delivery, or parking funds with a custodial platform. OrbitEscrow
uses a primitive Stellar already enforces at the network level.

The buyer creates a fresh escrow account funded with the task amount. Its
signers are set to buyer, worker/agent and arbiter — each weight 1, all
thresholds 2, master key weight 0. It is a native 2-of-3 multisig, so no
single party can move the funds, including the buyer who created the account.

Release is buyer + worker signing the payout to the worker. Refund is buyer +
arbiter signing repayment to the buyer. In a dispute, the arbiter co-signs
with either side, to the side they rule for. Every step is a real Stellar
transaction judges can verify on an explorer — there is no escrow server
holding keys and no contract to audit.

Proven end-to-end on Stellar testnet during the hackathon: escrow creation,
2-of-3 setup, a single-signer payout attempt rejected by the network with
tx_bad_auth, release to the worker, and a second escrow refunded to the buyer.
Transaction hashes are in proof.json and the README. `npm run prove`
reproduces the whole flow; `npm run dev` runs the web UI where you can create
an escrow, release/refund it, or try the buyer-alone payout and watch the
network reject it.

Honest scope: testnet prototype. The arbiter is a named account (arbiter
selection/reputation is planned, not built). Amounts are native XLM; the asset
is a parameter in the payout code, so USDC is a small next step, not yet
implemented or claimed. No mainnet deployment or custody claim.

Built during the hackathon period with AI coding assistance (disclosed per
the rules); design, scope and verification by the entrant.

**Repository:** https://github.com/ajibola-dev/orbitescrow

**Live demo (testnet):** https://orbitescrow.vercel.app

**Testnet proof (tx hashes):**
- Create escrow: 56dd7b9b7b05c202ce9c8a3cfb6854ca182b370769e242e9e9b57c7ceafcebbe
- Set 2-of-3 signers: 897f1de2a778e00d4e3774f127937c82aff38ba13e6ce007c6f15234bc3bf5d7
- Release (buyer + worker): 8f437bcc202edc5bb3f7bbd7a11c2a891e91757203caa3a0670a2a1fae920a0c
- Create escrow 2: 3d4ed67d5b0fbc6c72850a68e79bb7d6f020744d23635e0c964b8cfbd14cd673
- Set 2-of-3 signers: a57660d0efc8ce61c1b227e423455cd767c835b71275af0ea452f85fafba0f0c
- Refund (buyer + arbiter): dbba5f90507bf3ce410156944f381f6ef7ad7114638ef6363b37cc77ba7af66c
- Single-signer payout: rejected by network, tx_bad_auth

**Run instructions:** `npm install && npm run dev` for the UI;
`npm install && npm run prove` for the scripted testnet proof. No environment
variables or secrets required; demo accounts are Friendbot-funded on testnet.
