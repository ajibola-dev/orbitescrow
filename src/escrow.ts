import {
  Asset,
  Horizon,
  Keypair,
  Memo,
  Networks,
  Operation,
  TransactionBuilder,
} from "@stellar/stellar-sdk";

export const HORIZON_URL = "https://horizon-testnet.stellar.org";
export const FRIENDBOT_URL = "https://friendbot.stellar.org";
export const NETWORK_PASSPHRASE = Networks.TESTNET;

/** Reserve locked by an escrow account: (2 + 3 signer subentries) * 0.5 XLM. */
export const ESCROW_RESERVE_XLM = 2.5;
/** Extra buffer above reserve + task amount, for transaction fees. */
export const FEE_BUFFER_XLM = 0.5;

export const server = new Horizon.Server(HORIZON_URL);

export function explorerTxUrl(hash: string): string {
  return `https://stellar.expert/explorer/testnet/tx/${hash}`;
}

export function horizonTxUrl(hash: string): string {
  return `${HORIZON_URL}/transactions/${hash}`;
}

/** Fund a fresh testnet account with Friendbot (10,000 test XLM). No-op if it exists. */
export async function ensureFunded(publicKey: string): Promise<boolean> {
  try {
    await server.loadAccount(publicKey);
    return false;
  } catch {
    const res = await fetch(`${FRIENDBOT_URL}?addr=${encodeURIComponent(publicKey)}`);
    if (!res.ok) throw new Error(`Friendbot failed for ${publicKey}: ${res.status}`);
    await server.loadAccount(publicKey);
    return true;
  }
}

export interface EscrowCreated {
  escrowPublicKey: string;
  /** Master key of the escrow account. Weight is set to 0 during setup, so
   *  after setup this key alone cannot move funds. Still never publish it. */
  escrowSecret: string;
  createTxHash: string;
  setupTxHash: string;
  fundedXlm: string;
}

/**
 * Create a task escrow:
 *  1. Buyer creates a fresh account funded with task amount + reserve + fees.
 *  2. That account's signers are set to buyer / worker / arbiter, each weight 1,
 *     all thresholds 2, master weight 0 — a native Stellar 2-of-3 multisig.
 *     No single party (including the account creator) can move funds alone.
 */
export async function createEscrow(params: {
  buyer: Keypair;
  workerPublicKey: string;
  arbiterPublicKey: string;
  taskAmountXlm: number;
  taskId: string;
}): Promise<EscrowCreated> {
  const { buyer, workerPublicKey, arbiterPublicKey, taskAmountXlm, taskId } = params;
  const escrow = Keypair.random();
  const funded = taskAmountXlm + ESCROW_RESERVE_XLM + FEE_BUFFER_XLM;

  const buyerAccount = await server.loadAccount(buyer.publicKey());
  const createTx = new TransactionBuilder(buyerAccount, {
    fee: "10000",
    networkPassphrase: NETWORK_PASSPHRASE,
  })
    .addOperation(
      Operation.createAccount({
        destination: escrow.publicKey(),
        startingBalance: funded.toFixed(7),
      }),
    )
    .addMemo(Memo.text(`orbit:${taskId}`.slice(0, 28)))
    .setTimeout(120)
    .build();
  createTx.sign(buyer);
  const createRes = await server.submitTransaction(createTx);

  const escrowAccount = await server.loadAccount(escrow.publicKey());
  const setupTx = new TransactionBuilder(escrowAccount, {
    fee: "10000",
    networkPassphrase: NETWORK_PASSPHRASE,
  })
    .addOperation(
      Operation.setOptions({ signer: { ed25519PublicKey: buyer.publicKey(), weight: 1 } }),
    )
    .addOperation(
      Operation.setOptions({ signer: { ed25519PublicKey: workerPublicKey, weight: 1 } }),
    )
    .addOperation(
      Operation.setOptions({ signer: { ed25519PublicKey: arbiterPublicKey, weight: 1 } }),
    )
    .addOperation(
      Operation.setOptions({
        masterWeight: 0,
        lowThreshold: 2,
        medThreshold: 2,
        highThreshold: 2,
      }),
    )
    .addMemo(Memo.text(`orbit:${taskId}:2of3`.slice(0, 28)))
    .setTimeout(120)
    .build();
  setupTx.sign(escrow);
  const setupRes = await server.submitTransaction(setupTx);

  return {
    escrowPublicKey: escrow.publicKey(),
    escrowSecret: escrow.secret(),
    createTxHash: createRes.hash,
    setupTxHash: setupRes.hash,
    fundedXlm: funded.toFixed(7),
  };
}

/**
 * Pay out of an escrow. Release = buyer + worker sign, destination worker.
 * Refund = buyer + arbiter sign, destination buyer. Dispute resolution is
 * arbiter + either side, destination decided by the arbiter.
 * Any single signature is rejected by the network (threshold 2).
 */
export async function payoutEscrow(params: {
  escrowPublicKey: string;
  destinationPublicKey: string;
  amountXlm: number;
  signers: Keypair[];
  memo: string;
}): Promise<string> {
  const { escrowPublicKey, destinationPublicKey, amountXlm, signers, memo } = params;
  const escrowAccount = await server.loadAccount(escrowPublicKey);
  const tx = new TransactionBuilder(escrowAccount, {
    fee: "10000",
    networkPassphrase: NETWORK_PASSPHRASE,
  })
    .addOperation(
      Operation.payment({
        destination: destinationPublicKey,
        asset: Asset.native(),
        amount: amountXlm.toFixed(7),
      }),
    )
    .addMemo(Memo.text(memo.slice(0, 28)))
    .setTimeout(120)
    .build();
  tx.sign(...signers);
  const res = await server.submitTransaction(tx);
  return res.hash;
}

export interface AccountState {
  publicKey: string;
  balanceXlm: string;
  thresholds: { low: number; med: number; high: number };
  signers: { key: string; weight: number }[];
}

export async function getAccountState(publicKey: string): Promise<AccountState> {
  const account = await server.loadAccount(publicKey);
  const native = account.balances.find((b) => b.asset_type === "native");
  return {
    publicKey,
    balanceXlm: native && "balance" in native ? native.balance : "0",
    thresholds: {
      low: account.thresholds.low_threshold,
      med: account.thresholds.med_threshold,
      high: account.thresholds.high_threshold,
    },
    signers: account.signers.map((s) => ({ key: s.key, weight: s.weight })),
  };
}
