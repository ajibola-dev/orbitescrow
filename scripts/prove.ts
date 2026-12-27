/**
 * OrbitEscrow end-to-end proof on Stellar testnet.
 *
 * Proves, with real transactions:
 *  1. create escrow -> set 2-of-3 signers (buyer/worker/arbiter, master weight 0)
 *  2. a single signature CANNOT pay out (network rejects it)
 *  3. release: buyer + worker sign -> worker is paid
 *  4. refund:  buyer + arbiter sign -> buyer is repaid (second escrow)
 *
 * Keys are read/written at $ORBIT_KEYS (default ./.keys.json, gitignored).
 * Secrets are never printed. Public proof lands in proof.json.
 */
import { existsSync, readFileSync, writeFileSync, chmodSync } from "node:fs";
import { Keypair } from "@stellar/stellar-sdk";
import {
  createEscrow,
  ensureFunded,
  explorerTxUrl,
  getAccountState,
  horizonTxUrl,
  payoutEscrow,
} from "../src/escrow.js";

const KEYS_PATH = process.env.ORBIT_KEYS ?? ".keys.json";
const TASK_XLM = 10;

interface Keys {
  buyer: string;
  worker: string;
  arbiter: string;
  escrows: Record<string, string>;
}

function loadOrCreateKeys(): Keys {
  if (existsSync(KEYS_PATH)) return JSON.parse(readFileSync(KEYS_PATH, "utf8")) as Keys;
  const keys: Keys = {
    buyer: Keypair.random().secret(),
    worker: Keypair.random().secret(),
    arbiter: Keypair.random().secret(),
    escrows: {},
  };
  saveKeys(keys);
  return keys;
}

function saveKeys(keys: Keys): void {
  writeFileSync(KEYS_PATH, JSON.stringify(keys, null, 2), { mode: 0o600 });
  chmodSync(KEYS_PATH, 0o600);
}

async function main(): Promise<void> {
  const keys = loadOrCreateKeys();
  const buyer = Keypair.fromSecret(keys.buyer);
  const worker = Keypair.fromSecret(keys.worker);
  const arbiter = Keypair.fromSecret(keys.arbiter);

  for (const [role, kp] of [["buyer", buyer], ["worker", worker], ["arbiter", arbiter]] as const) {
    const funded = await ensureFunded(kp.publicKey());
    console.log(`${role}: ${kp.publicKey()}${funded ? " (friendbot funded)" : ""}`);
  }

  const proof: Record<string, unknown> = {
    network: "Stellar testnet",
    taskAmountXlm: TASK_XLM,
    buyer: buyer.publicKey(),
    worker: worker.publicKey(),
    arbiter: arbiter.publicKey(),
    generatedAt: new Date().toISOString(),
  };
  const tx = (hash: string) => ({ hash, explorer: explorerTxUrl(hash), horizon: horizonTxUrl(hash) });

  // --- Escrow 1: release path -------------------------------------------------
  const escrow1 = await createEscrow({
    buyer,
    workerPublicKey: worker.publicKey(),
    arbiterPublicKey: arbiter.publicKey(),
    taskAmountXlm: TASK_XLM,
    taskId: "task-release-1",
  });
  keys.escrows[escrow1.escrowPublicKey] = escrow1.escrowSecret;
  saveKeys(keys);
  console.log(`escrow1: ${escrow1.escrowPublicKey} funded ${escrow1.fundedXlm} XLM`);
  console.log(`  create tx: ${escrow1.createTxHash}`);
  console.log(`  2-of-3 setup tx: ${escrow1.setupTxHash}`);
  const state1 = await getAccountState(escrow1.escrowPublicKey);
  console.log(`  thresholds low/med/high = ${state1.thresholds.low}/${state1.thresholds.med}/${state1.thresholds.high}, signers = ${state1.signers.map((s) => `${s.key.slice(0, 6)}…w${s.weight}`).join(", ")}`);

  // Negative test: buyer alone must not be able to pay out.
  let singleSignerRejected = false;
  let singleSignerError = "";
  try {
    await payoutEscrow({
      escrowPublicKey: escrow1.escrowPublicKey,
      destinationPublicKey: worker.publicKey(),
      amountXlm: TASK_XLM,
      signers: [buyer],
      memo: "orbit:task-release-1:release",
    });
  } catch (err) {
    singleSignerRejected = true;
    const e = err as { response?: { data?: { extras?: { result_codes?: unknown } } }; message?: string };
    singleSignerError = JSON.stringify(e.response?.data?.extras?.result_codes ?? e.message ?? "rejected");
  }
  console.log(`  single-signer payout rejected by network: ${singleSignerRejected} ${singleSignerError}`);
  if (!singleSignerRejected) throw new Error("SECURITY FAILURE: single signer moved escrow funds");

  const workerBefore = await getAccountState(worker.publicKey());
  const releaseHash = await payoutEscrow({
    escrowPublicKey: escrow1.escrowPublicKey,
    destinationPublicKey: worker.publicKey(),
    amountXlm: TASK_XLM,
    signers: [buyer, worker],
    memo: "orbit:task-release-1:release",
  });
  const workerAfter = await getAccountState(worker.publicKey());
  console.log(`  release tx (buyer+worker): ${releaseHash}`);
  console.log(`  worker balance ${workerBefore.balanceXlm} -> ${workerAfter.balanceXlm} XLM`);

  proof.release = {
    escrow: escrow1.escrowPublicKey,
    createTx: tx(escrow1.createTxHash),
    setupTx: tx(escrow1.setupTxHash),
    escrowStateAfterSetup: state1,
    singleSignerRejected,
    singleSignerError,
    releaseTx: tx(releaseHash),
    workerBalanceBefore: workerBefore.balanceXlm,
    workerBalanceAfter: workerAfter.balanceXlm,
  };

  // --- Escrow 2: refund path --------------------------------------------------
  const escrow2 = await createEscrow({
    buyer,
    workerPublicKey: worker.publicKey(),
    arbiterPublicKey: arbiter.publicKey(),
    taskAmountXlm: TASK_XLM,
    taskId: "task-refund-1",
  });
  keys.escrows[escrow2.escrowPublicKey] = escrow2.escrowSecret;
  saveKeys(keys);
  console.log(`escrow2: ${escrow2.escrowPublicKey} funded ${escrow2.fundedXlm} XLM`);
  console.log(`  create tx: ${escrow2.createTxHash}`);
  console.log(`  2-of-3 setup tx: ${escrow2.setupTxHash}`);

  const buyerBefore = await getAccountState(buyer.publicKey());
  const refundHash = await payoutEscrow({
    escrowPublicKey: escrow2.escrowPublicKey,
    destinationPublicKey: buyer.publicKey(),
    amountXlm: TASK_XLM,
    signers: [buyer, arbiter],
    memo: "orbit:task-refund-1:refund",
  });
  const buyerAfter = await getAccountState(buyer.publicKey());
  console.log(`  refund tx (buyer+arbiter): ${refundHash}`);
  console.log(`  buyer balance ${buyerBefore.balanceXlm} -> ${buyerAfter.balanceXlm} XLM`);

  proof.refund = {
    escrow: escrow2.escrowPublicKey,
    createTx: tx(escrow2.createTxHash),
    setupTx: tx(escrow2.setupTxHash),
    refundTx: tx(refundHash),
    buyerBalanceBefore: buyerBefore.balanceXlm,
    buyerBalanceAfter: buyerAfter.balanceXlm,
  };

  writeFileSync("proof.json", JSON.stringify(proof, null, 2));
  console.log("proof.json written. All flows proven on testnet.");
}

main().catch((err) => {
  console.error("PROOF FAILED:", err?.response?.data ?? err);
  process.exit(1);
});
