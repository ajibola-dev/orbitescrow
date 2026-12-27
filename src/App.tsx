import { useCallback, useEffect, useState } from "react";
import { Keypair } from "@stellar/stellar-sdk";
import {
  createEscrow,
  ensureFunded,
  explorerTxUrl,
  getAccountState,
  payoutEscrow,
  type AccountState,
} from "./escrow";

type Role = "buyer" | "worker" | "arbiter";
type RoleKeys = Record<Role, string>;

interface EscrowRecord {
  id: string;
  label: string;
  amountXlm: number;
  escrowPublicKey: string;
  createTxHash: string;
  setupTxHash: string;
  status: "funded" | "released" | "refunded";
  payoutTxHash?: string;
  createdAt: string;
}

const KEYS_STORAGE = "orbitescrow-demo-keys";
const ESCROWS_STORAGE = "orbitescrow-escrows";

const PROOF = [
  ["Create escrow", "56dd7b9b7b05c202ce9c8a3cfb6854ca182b370769e242e9e9b57c7ceafcebbe"],
  ["Set 2-of-3 signers", "897f1de2a778e00d4e3774f127937c82aff38ba13e6ce007c6f15234bc3bf5d7"],
  ["Release to worker (buyer + worker)", "8f437bcc202edc5bb3f7bbd7a11c2a891e91757203caa3a0670a2a1fae920a0c"],
  ["Refund to buyer (buyer + arbiter)", "dbba5f90507bf3ce410156944f381f6ef7ad7114638ef6363b37cc77ba7af66c"],
] as const;

function short(key: string): string {
  return `${key.slice(0, 6)}…${key.slice(-4)}`;
}

export default function App() {
  const [keys, setKeys] = useState<RoleKeys | null>(() => {
    try {
      const raw = localStorage.getItem(KEYS_STORAGE);
      return raw ? (JSON.parse(raw) as RoleKeys) : null;
    } catch {
      return null;
    }
  });
  const [escrows, setEscrows] = useState<EscrowRecord[]>(() => {
    try {
      return JSON.parse(localStorage.getItem(ESCROWS_STORAGE) ?? "[]") as EscrowRecord[];
    } catch {
      return [];
    }
  });
  const [balances, setBalances] = useState<Partial<Record<Role, AccountState>>>({});
  const [label, setLabel] = useState("Summarise this dataset");
  const [amount, setAmount] = useState("10");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const persistEscrows = useCallback((next: EscrowRecord[]) => {
    setEscrows(next);
    localStorage.setItem(ESCROWS_STORAGE, JSON.stringify(next));
  }, []);

  const refreshBalances = useCallback(async (k: RoleKeys) => {
    const entries = await Promise.all(
      (Object.keys(k) as Role[]).map(async (role) => {
        try {
          return [role, await getAccountState(Keypair.fromSecret(k[role]).publicKey())] as const;
        } catch {
          return [role, undefined] as const;
        }
      }),
    );
    setBalances(Object.fromEntries(entries.filter(([, v]) => v)));
  }, []);

  useEffect(() => {
    if (keys) void refreshBalances(keys);
  }, [keys, refreshBalances]);

  async function run(name: string, fn: () => Promise<void>) {
    setBusy(name);
    setError(null);
    setNotice(null);
    try {
      await fn();
    } catch (err) {
      const e = err as { response?: { data?: { extras?: { result_codes?: unknown } } }; message?: string };
      setError(
        e.response?.data?.extras?.result_codes
          ? `Network rejected it: ${JSON.stringify(e.response.data.extras.result_codes)}`
          : (e.message ?? "Something failed"),
      );
    } finally {
      setBusy(null);
    }
  }

  const generateKeys = () =>
    run("keys", async () => {
      const next: RoleKeys = {
        buyer: Keypair.random().secret(),
        worker: Keypair.random().secret(),
        arbiter: Keypair.random().secret(),
      };
      for (const role of Object.keys(next) as Role[]) {
        await ensureFunded(Keypair.fromSecret(next[role]).publicKey());
      }
      localStorage.setItem(KEYS_STORAGE, JSON.stringify(next));
      setKeys(next);
      setNotice("Demo buyer, worker and arbiter funded with 10,000 test XLM each via Friendbot.");
    });

  const create = () =>
    run("create", async () => {
      if (!keys) return;
      const amountXlm = Number(amount);
      if (!Number.isFinite(amountXlm) || amountXlm <= 0) throw new Error("Enter a positive amount");
      const buyer = Keypair.fromSecret(keys.buyer);
      const result = await createEscrow({
        buyer,
        workerPublicKey: Keypair.fromSecret(keys.worker).publicKey(),
        arbiterPublicKey: Keypair.fromSecret(keys.arbiter).publicKey(),
        taskAmountXlm: amountXlm,
        taskId: label.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 18) || "task",
      });
      persistEscrows([
        {
          id: result.escrowPublicKey,
          label,
          amountXlm,
          escrowPublicKey: result.escrowPublicKey,
          createTxHash: result.createTxHash,
          setupTxHash: result.setupTxHash,
          status: "funded",
          createdAt: new Date().toISOString(),
        },
        ...escrows,
      ]);
      await refreshBalances(keys);
      setNotice("Escrow funded and locked 2-of-3. No single party can move it now.");
    });

  const payout = (record: EscrowRecord, kind: "released" | "refunded") =>
    run(`${kind}-${record.id}`, async () => {
      if (!keys) return;
      const buyer = Keypair.fromSecret(keys.buyer);
      const worker = Keypair.fromSecret(keys.worker);
      const arbiter = Keypair.fromSecret(keys.arbiter);
      const hash = await payoutEscrow({
        escrowPublicKey: record.escrowPublicKey,
        destinationPublicKey: kind === "released" ? worker.publicKey() : buyer.publicKey(),
        amountXlm: record.amountXlm,
        signers: kind === "released" ? [buyer, worker] : [buyer, arbiter],
        memo: `orbit:${kind}`,
      });
      persistEscrows(
        escrows.map((e) => (e.id === record.id ? { ...e, status: kind, payoutTxHash: hash } : e)),
      );
      await refreshBalances(keys);
      setNotice(kind === "released" ? "Released to the worker." : "Refunded to the buyer.");
    });

  const trySingleSigner = (record: EscrowRecord) =>
    run(`single-${record.id}`, async () => {
      if (!keys) return;
      await payoutEscrow({
        escrowPublicKey: record.escrowPublicKey,
        destinationPublicKey: Keypair.fromSecret(keys.worker).publicKey(),
        amountXlm: record.amountXlm,
        signers: [Keypair.fromSecret(keys.buyer)],
        memo: "orbit:single-signer-test",
      });
      setError("Unexpected: a single signature moved the funds.");
    });

  return (
    <main>
      <header>
        <div className="orbit" aria-hidden="true"><span /></div>
        <h1>OrbitEscrow</h1>
        <p className="tagline">
          Pay an AI agent or freelancer per task, without trusting them — or a platform —
          with the money first. The escrow is a Stellar account locked <strong>2-of-3</strong>:
          buyer, worker, arbiter. The network itself rejects any payout signed by one party alone.
        </p>
        <p className="badge">Stellar testnet · native multisig · no smart contract, no custodian</p>
      </header>

      <section className="how">
        <div><b>1. Fund</b><span>Buyer creates an escrow account with the task amount.</span></div>
        <div><b>2. Lock</b><span>Signers set buyer / worker / arbiter, thresholds 2, master weight 0.</span></div>
        <div><b>3. Settle</b><span>Release = buyer + worker. Refund = buyer + arbiter. Dispute = arbiter + either side.</span></div>
      </section>

      {error && <p className="alert error">{error}</p>}
      {notice && <p className="alert ok">{notice}</p>}

      <section className="card">
        <h2>Demo parties</h2>
        <p className="muted">
          Testnet only. Demo keys are generated in your browser and stored locally —
          never use them with real funds.
        </p>
        {!keys ? (
          <button onClick={generateKeys} disabled={busy !== null}>
            {busy === "keys" ? "Funding via Friendbot…" : "Generate & fund demo parties"}
          </button>
        ) : (
          <ul className="parties">
            {(Object.keys(keys) as Role[]).map((role) => {
              const pub = Keypair.fromSecret(keys[role]).publicKey();
              return (
                <li key={role}>
                  <span className="role">{role}</span>
                  <a href={`https://stellar.expert/explorer/testnet/account/${pub}`} target="_blank" rel="noreferrer">
                    {short(pub)}
                  </a>
                  <span className="muted">{balances[role] ? `${Number(balances[role]!.balanceXlm).toLocaleString()} XLM` : "…"}</span>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {keys && (
        <section className="card">
          <h2>New task escrow</h2>
          <label>
            Task
            <input value={label} onChange={(e) => setLabel(e.target.value)} maxLength={60} />
          </label>
          <label>
            Amount (test XLM)
            <input value={amount} onChange={(e) => setAmount(e.target.value)} inputMode="decimal" />
          </label>
          <p className="muted">Funds amount + 2.5 XLM account reserve + 0.5 fee buffer.</p>
          <button onClick={create} disabled={busy !== null}>
            {busy === "create" ? "Creating & locking 2-of-3…" : "Create escrow"}
          </button>
        </section>
      )}

      {escrows.length > 0 && (
        <section className="card">
          <h2>Escrows</h2>
          {escrows.map((record) => (
            <article key={record.id} className="escrow">
              <div className="escrow-head">
                <b>{record.label}</b>
                <span className={`status ${record.status}`}>{record.status}</span>
              </div>
              <p className="muted">
                {record.amountXlm} XLM · escrow{" "}
                <a href={`https://stellar.expert/explorer/testnet/account/${record.escrowPublicKey}`} target="_blank" rel="noreferrer">
                  {short(record.escrowPublicKey)}
                </a>
              </p>
              <p className="txs">
                <a href={explorerTxUrl(record.createTxHash)} target="_blank" rel="noreferrer">create tx</a>
                <a href={explorerTxUrl(record.setupTxHash)} target="_blank" rel="noreferrer">2-of-3 setup tx</a>
                {record.payoutTxHash && (
                  <a href={explorerTxUrl(record.payoutTxHash)} target="_blank" rel="noreferrer">payout tx</a>
                )}
              </p>
              {record.status === "funded" && (
                <div className="actions">
                  <button onClick={() => payout(record, "released")} disabled={busy !== null}>
                    Release · buyer + worker
                  </button>
                  <button className="ghost" onClick={() => payout(record, "refunded")} disabled={busy !== null}>
                    Refund · buyer + arbiter
                  </button>
                  <button className="ghost danger" onClick={() => trySingleSigner(record)} disabled={busy !== null}>
                    Try buyer alone (must fail)
                  </button>
                </div>
              )}
            </article>
          ))}
        </section>
      )}

      <section className="card">
        <h2>Proven on testnet</h2>
        <p className="muted">
          Scripted end-to-end proof (<code>npm run prove</code>), including a single-signer
          payout the network rejected with <code>tx_bad_auth</code> before release.
        </p>
        <ul className="proof">
          {PROOF.map(([name, hash]) => (
            <li key={hash}>
              <span>{name}</span>
              <a href={explorerTxUrl(hash)} target="_blank" rel="noreferrer">{hash.slice(0, 12)}…</a>
            </li>
          ))}
        </ul>
      </section>

      <footer>
        <p>
          Honest scope: testnet prototype. The arbiter is a named account; amounts are native XLM
          (USDC-ready by parameter, not yet implemented); no mainnet or custody claim.
        </p>
      </footer>
    </main>
  );
}
