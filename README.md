# QuietPayroll

**Confidential payroll records and private stablecoin payouts on BNB Smart Chain testnet.**

QuietPayroll combines an encrypted salary ledger with Zama's confidential-token primitives. The ledger keeps salary values encrypted on-chain. Employees can decrypt only their own salary record, and the owner must explicitly grant ACL access before reading the encrypted payroll aggregate. Private payouts use the confidential USDC wrapper discovered from Zama's on-chain wrapper registry.

## Multi-company architecture

QuietPayroll now uses a factory-and-instance model:

- `QuietPayrollFactory` is the shared entry point for creating payroll contracts.
- Any wallet can call `createPayroll(companyName)`; the caller becomes the owner of the new instance.
- One wallet can create multiple instances for subsidiaries, business units, or separate legal entities.
- The factory indexes all instances and exposes per-owner and global registries.
- Each payroll instance has independent ownership, batches, employee records, and encrypted aggregate state. The factory has no administrative access to instance payroll data.

Deploy the factory to BNB testnet with:

```bash
BSC_TESTNET_RPC_URL=https://bsc-testnet.publicnode.com PRIVATE_KEY=0x... npm run deploy:factory:bsc-testnet
```

The older standalone deployment command remains available for direct single-instance deployments.

## Components

### 1. Encrypted payroll ledger

- Owner opens payroll batches.
- Owner encrypts salary inputs client-side and submits encrypted values with input proofs.
- Contract stores encrypted salary per employee and updates an encrypted aggregate using FHE arithmetic.
- Employee can retrieve and decrypt only their own encrypted salary handle.
- Owner can explicitly grant ACL access to the encrypted aggregate, then decrypt it with a user permit.
- No plaintext salary values are emitted in events or stored in public mappings.

### 2. Confidential USDC payouts

The web app uses the official Zama React SDK on BNB Smart Chain Testnet to discover confidential token wrappers and perform:

- Mint 10 test USDCMock units to the connected wallet.
- Public USDCMock → confidential cUSDCMock shielding.
- Confidential cUSDCMock → confidential employee payout.
- Confidential balance decryption after an explicit permit.
- Confidential cUSDCMock → public USDCMock unshielding.

Wallet addresses, transaction timing and contract interactions remain public. The transferred amount and confidential balance state are encrypted.

### 3. Web app

The Next.js app lives in `web/`.

```bash
cd web
npm install
npm run dev
```

Copy `web/.env.example` to `web/.env.local`. Set `NEXT_PUBLIC_PAYROLL_ADDRESS` after deploying the contract to BNB Smart Chain Testnet. Without this address, the confidential-token flows still work but the custom salary ledger is shown as not deployed.

## Contract development

Node.js 22+.

```bash
npm install
npm run compile
npm test
```

Deploy a standalone ledger:

```bash
BSC_TESTNET_RPC_URL=https://bsc-testnet.publicnode.com PRIVATE_KEY=0x... npm run deploy:bsc-testnet
```

Keep the deployer private key out of source control and browser environment variables. The deployment script prints the deployed contract address; set that address in `web/.env.local`.

## Network

- BNB Smart Chain Testnet
- Chain ID: 97
- Explorer: https://testnet.bscscan.com
- Zama relayer: https://relayer.testnet.zama.org (proxied server-side by the Next.js app)

## Safety and privacy boundaries

- Salary values are encrypted using FHEVM euint64.
- The employee ACL is granted when the encrypted salary is written.
- Owner access to the payroll aggregate is explicit and separately tested.
- The custom contract is an encrypted salary ledger; it does not itself transfer tokens.
- Confidential payouts are performed by the cUSDCMock wrapper through the Zama SDK.
- The app is unaudited and testnet-only. Do not use real funds or real payroll data.

## Test coverage

- Owner authorization and batch metadata.
- Invalid batch and employee handling.
- Encrypted salary ingestion.
- Employee-only salary handle access.
- Explicit owner ACL access to the encrypted payroll aggregate.
- Web app TypeScript checks and production build.
