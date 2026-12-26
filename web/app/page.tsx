"use client";

import { useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  createPublicClient, http, formatUnits, parseUnits, keccak256, stringToHex, getAddress,
  isAddress, type Address, type Hex,
} from "viem";
import {
  useZamaSDK, useListPairs, useHasPermit, useGrantPermit, useConfidentialBalance,
  useShield, useUnshield, useConfidentialTransfer, useEncrypt, useDecryptValues,
} from "@zama-fhe/react-sdk";
import type { TokenWrapperPairWithMetadata } from "@zama-fhe/sdk";
import { bscTestnet, BSC_TESTNET_RPC_URL, BSC_TESTNET_CHAIN_ID_HEX, BSC_TESTNET_EXPLORER } from "@/lib/config";
import { getEthereumProvider } from "@/lib/ethereum";

const FACTORY_ADDRESS = process.env.NEXT_PUBLIC_FACTORY_ADDRESS as Address | undefined;
const LEGACY_PAYROLL_ADDRESS = process.env.NEXT_PUBLIC_PAYROLL_ADDRESS as Address | undefined;
const MAX_U64 = (1n << 64n) - 1n;
const publicClient = createPublicClient({ chain: bscTestnet, transport: http(BSC_TESTNET_RPC_URL) });

function formatClearValue(value: unknown, decimals: number): string | null {
  if (value === undefined || value === null) return null;
  return formatUnits(BigInt(value as string | number | bigint), decimals);
}

const mintAbi = [{type:"function",name:"mint",stateMutability:"nonpayable",inputs:[{name:"to",type:"address"},{name:"amount",type:"uint256"}],outputs:[]}] as const;

const factoryAbi = [
  { type:"function", name:"createPayroll", stateMutability:"nonpayable", inputs:[{name:"companyName",type:"string"}], outputs:[{type:"address"}] },
  { type:"function", name:"getPayrollsByOwner", stateMutability:"view", inputs:[{name:"owner",type:"address"}], outputs:[{type:"address[]"}] },
  { type:"function", name:"payrollCount", stateMutability:"view", inputs:[], outputs:[{type:"uint256"}] },
] as const;

const payrollAbi = [
  { type:"function", name:"owner", stateMutability:"view", inputs:[], outputs:[{type:"address"}] },
  { type:"function", name:"companyName", stateMutability:"view", inputs:[], outputs:[{type:"string"}] },
  { type:"function", name:"batchCount", stateMutability:"view", inputs:[], outputs:[{type:"uint256"}] },
  { type:"function", name:"batchIds", stateMutability:"view", inputs:[{name:"batchNumber",type:"uint256"}], outputs:[{type:"bytes32"}] },
  { type:"function", name:"openBatch", stateMutability:"nonpayable", inputs:[{name:"batchId",type:"bytes32"}], outputs:[{type:"uint256"}] },
  { type:"function", name:"setEncryptedSalaries", stateMutability:"nonpayable", inputs:[
    {name:"batchNumber",type:"uint256"},{name:"batchId",type:"bytes32"},{name:"employees",type:"address[]"},{name:"encryptedAmounts",type:"bytes32[]"},{name:"inputProof",type:"bytes"}
  ], outputs:[] },
  { type:"function", name:"hasMySalary", stateMutability:"view", inputs:[{name:"batchNumber",type:"uint256"}], outputs:[{type:"bool"}] },
  { type:"function", name:"myEncryptedSalary", stateMutability:"view", inputs:[{name:"batchNumber",type:"uint256"}], outputs:[{type:"bytes32"}] },
  { type:"function", name:"grantOwnerPayrollTotalAccess", stateMutability:"nonpayable", inputs:[{name:"batchNumber",type:"uint256"}], outputs:[{type:"bytes32"}] },
  { type:"function", name:"ownerEncryptedPayrollTotal", stateMutability:"view", inputs:[{name:"batchNumber",type:"uint256"}], outputs:[{type:"bytes32"}] },
] as const;

declare global {
  interface Window { ethereum?: { request(args:{method:string;params?:unknown[]}):Promise<unknown>; on?(event:string,listener:(...args:unknown[])=>void):void; removeListener?(event:string,listener:(...args:unknown[])=>void):void } }
}

export default function Home() {
  const [address,setAddress]=useState<Address|undefined>();
  const [chainId,setChainId]=useState<string>();
  const [connecting,setConnecting]=useState(false);
  const [selectedToken,setSelectedToken]=useState<Address|undefined>();
  const [selectedPayroll,setSelectedPayroll]=useState<Address|undefined>();
  const [manualPayroll,setManualPayroll]=useState("");
  const [companyName,setCompanyName]=useState("");
  const [status,setStatus]=useState("");
  const [busy,setBusy]=useState(false);
  const [shieldAmount,setShieldAmount]=useState("100");
  const [unshieldAmount,setUnshieldAmount]=useState("10");
  const [batchEntries,setBatchEntries]=useState("");
  const [batchName,setBatchName]=useState("December 2026");
  const [batchNumber,setBatchNumber]=useState("1");
  const [totalAccessBatch,setTotalAccessBatch]=useState("");
  const [payoutRecipient,setPayoutRecipient]=useState("");
  const [payoutAmount,setPayoutAmount]=useState("100");

  const sdk=useZamaSDK();
  const queryClient=useQueryClient();
  const {data:pairsData,isPending:pairsPending,isError:pairsError}=useListPairs({metadata:true});
  const pairs=useMemo(()=>((pairsData?.items??[]).filter((p):p is TokenWrapperPairWithMetadata=>p.isValid&&"underlying" in p)),[pairsData]);
  const stablePairs=pairs.filter(p=>/usdc/i.test(p.underlying.symbol)||/usdc/i.test(p.confidential.symbol));
  const tokenPairs=stablePairs.length?stablePairs:pairs;
  const token=tokenPairs.find(p=>p.confidentialTokenAddress===selectedToken)??tokenPairs[0];
  const tokenAddress=token?.confidentialTokenAddress;

  const ownedPayrollsQuery=useQuery({
    queryKey:["factory-payrolls",FACTORY_ADDRESS,address],
    queryFn:()=>publicClient.readContract({address:FACTORY_ADDRESS!,abi:factoryAbi,functionName:"getPayrollsByOwner",args:[address!]}),
    enabled:!!FACTORY_ADDRESS&&!!address,
  });
  const ownedPayrolls=(ownedPayrollsQuery.data??[]) as Address[];
  const activePayrollAddress=selectedPayroll??(manualPayroll&&isAddress(manualPayroll)?getAddress(manualPayroll):ownedPayrolls[0]??LEGACY_PAYROLL_ADDRESS);
  const permitAddresses=[...(tokenAddress?[tokenAddress]:[]),...(activePayrollAddress?[activePayrollAddress]:[])];
  const {data:hasTokenPermit}=useHasPermit({contractAddresses:tokenAddress?[tokenAddress]:[]});
  const {data:hasPayrollPermit}=useHasPermit({contractAddresses:activePayrollAddress?[activePayrollAddress]:[]});
  const grantPermit=useGrantPermit();
  const {data:privateBalance,isLoading:balanceLoading,error:balanceError}=useConfidentialBalance(
    {address:tokenAddress??("0x0000000000000000000000000000000000000000" as Address),account:address},
    {enabled:!!address&&!!tokenAddress&&!!hasTokenPermit}
  );
  const shield=useShield({address:tokenAddress??("0x0000000000000000000000000000000000000000" as Address)});
  const unshield=useUnshield(tokenAddress??("0x0000000000000000000000000000000000000000" as Address));
  const confidentialTransfer=useConfidentialTransfer({address:tokenAddress??("0x0000000000000000000000000000000000000000" as Address)});
  const encrypt=useEncrypt();

  const ownerQuery=useQuery({
    queryKey:["payroll-owner",activePayrollAddress],
    queryFn:()=>publicClient.readContract({address:activePayrollAddress!,abi:payrollAbi,functionName:"owner"}),
    enabled:!!activePayrollAddress,
  });
  const companyNameQuery=useQuery({
    queryKey:["payroll-company-name",activePayrollAddress],
    queryFn:()=>publicClient.readContract({address:activePayrollAddress!,abi:payrollAbi,functionName:"companyName"}),
    enabled:!!activePayrollAddress,
  });
  const countQuery=useQuery({
    queryKey:["payroll-batch-count",activePayrollAddress],
    queryFn:()=>publicClient.readContract({address:activePayrollAddress!,abi:payrollAbi,functionName:"batchCount"}),
    enabled:!!activePayrollAddress,
  });
  const batchIdQuery=useQuery({
    queryKey:["payroll-batch-id",activePayrollAddress,batchNumber],
    queryFn:()=>publicClient.readContract({address:activePayrollAddress!,abi:payrollAbi,functionName:"batchIds",args:[BigInt(batchNumber)]}),
    enabled:!!activePayrollAddress&&/^\d+$/.test(batchNumber)&&BigInt(batchNumber)>0n,
  });
  const isOwner=!!address&&!!ownerQuery.data&&address.toLowerCase()===String(ownerQuery.data).toLowerCase();
  const hasSalaryQuery=useQuery({
    queryKey:["my-payroll-salary",activePayrollAddress,address,batchNumber],
    queryFn:()=>publicClient.readContract({address:activePayrollAddress!,abi:payrollAbi,functionName:"hasMySalary",args:[BigInt(batchNumber)],account:address!}),
    enabled:!!activePayrollAddress&&!!address&&!isOwner&&/^\d+$/.test(batchNumber)&&BigInt(batchNumber)>0n,
  });
  const salaryHandleQuery=useQuery({
    queryKey:["my-payroll-salary-handle",activePayrollAddress,address,batchNumber],
    queryFn:()=>publicClient.readContract({address:activePayrollAddress!,abi:payrollAbi,functionName:"myEncryptedSalary",args:[BigInt(batchNumber)],account:address!}),
    enabled:!!activePayrollAddress&&!!address&&!isOwner&&hasSalaryQuery.data===true&&/^\d+$/.test(batchNumber)&&BigInt(batchNumber)>0n,
  });
  const totalHandleQuery=useQuery({
    queryKey:["payroll-total-handle",activePayrollAddress,address,batchNumber],
    queryFn:()=>publicClient.readContract({address:activePayrollAddress!,abi:payrollAbi,functionName:"ownerEncryptedPayrollTotal",args:[BigInt(batchNumber)],account:address!}),
    enabled:!!activePayrollAddress&&isOwner&&totalAccessBatch===batchNumber&&/^\d+$/.test(batchNumber)&&BigInt(batchNumber)>0n,
  });
  const salaryHandle=salaryHandleQuery.data as Hex|undefined;
  const totalHandle=totalHandleQuery.data as Hex|undefined;
  const salaryDecrypt=useDecryptValues(salaryHandle&&activePayrollAddress?[{encryptedValue:salaryHandle,contractAddress:activePayrollAddress}]:[],{enabled:!!salaryHandle&&!!hasPayrollPermit});
  const totalDecrypt=useDecryptValues(totalHandle&&activePayrollAddress?[{encryptedValue:totalHandle,contractAddress:activePayrollAddress}]:[],{enabled:!!totalHandle&&!!hasPayrollPermit});

  useEffect(()=>{
    const eth=getEthereumProvider();
    if(!eth)return;
    Promise.all([eth.request({method:"eth_accounts"}),eth.request({method:"eth_chainId"})]).then(([accounts,chain])=>{
      setAddress((accounts as string[])[0] as Address|undefined);setChainId(chain as string);
    }).catch(()=>{});
    const onAccounts=(accounts:unknown)=>setAddress(((accounts as string[])[0]??undefined) as Address|undefined);
    const onChain=(chain:unknown)=>setChainId(chain as string);
    eth.on?.("accountsChanged",onAccounts);eth.on?.("chainChanged",onChain);
    return()=>{eth.removeListener?.("accountsChanged",onAccounts);eth.removeListener?.("chainChanged",onChain);};
  },[]);

  async function createCompanyPayroll(){
    if(!FACTORY_ADDRESS||!sdk.signer||!address||!companyName.trim())return;
    setBusy(true);
    try{
      const name=companyName.trim();
      if(name.length>64)throw new Error("Company or payroll name must be 64 characters or fewer.");
      const tx=await sdk.signer.writeContract({address:FACTORY_ADDRESS,abi:factoryAbi,functionName:"createPayroll",args:[name]});
      setStatus("Creating your company payroll contract…");
      await sdk.provider.waitForTransactionReceipt(tx);
      await queryClient.invalidateQueries({queryKey:["factory-payrolls"]});
      const list=await publicClient.readContract({address:FACTORY_ADDRESS,abi:factoryAbi,functionName:"getPayrollsByOwner",args:[address]});
      const latest=(list as Address[]).at(-1);
      if(latest){setSelectedPayroll(latest);setManualPayroll("");setBatchNumber("1");setTotalAccessBatch("");}
      setCompanyName("");
      setStatus("Company payroll created. Its independent contract is ready to configure.");
      await queryClient.invalidateQueries();
    }catch(e){setStatus(e instanceof Error?e.message:"Could not create company payroll.");}
    finally{setBusy(false);}
  }

  function openExistingPayroll(){
    if(!isAddress(manualPayroll)){setStatus("Enter a valid payroll contract address.");return;}
    setSelectedPayroll(undefined);
    setBatchNumber("1");setTotalAccessBatch("");
    setStatus("Payroll workspace selected. Checking ownership and employee access…");
  }

  async function connectWallet(){
    setConnecting(true);setStatus("");
    try{
      if(!window.ethereum)throw new Error("Install MetaMask, Rabby or another EVM wallet.");
      const accounts=await window.ethereum.request({method:"eth_requestAccounts"}) as string[];
      let chain=await window.ethereum.request({method:"eth_chainId"}) as string;
      if(chain!==BSC_TESTNET_CHAIN_ID_HEX){
        try{await window.ethereum.request({method:"wallet_switchEthereumChain",params:[{chainId:BSC_TESTNET_CHAIN_ID_HEX}]});}
        catch(error){if((error as {code?:number}).code===4902)await window.ethereum.request({method:"wallet_addEthereumChain",params:[{chainId:BSC_TESTNET_CHAIN_ID_HEX,chainName:"BNB Smart Chain Testnet",nativeCurrency:{name:"tBNB",symbol:"tBNB",decimals:18},rpcUrls:[BSC_TESTNET_RPC_URL],blockExplorerUrls:[BSC_TESTNET_EXPLORER]}]});else throw error;}
        chain=await window.ethereum.request({method:"eth_chainId"}) as string;
      }
      setAddress(accounts[0] as Address|undefined);setChainId(chain);
      // Rebuild the Zama SDK config with the newly authorized wallet account.
      window.dispatchEvent(new Event("quietpayroll:wallet-connected"));
      if(chain!==BSC_TESTNET_CHAIN_ID_HEX)throw new Error("Switch to BNB Smart Chain Testnet (chain ID 97).");
      setStatus("Wallet connected to BNB Smart Chain Testnet.");
    }catch(e){setStatus(e instanceof Error?e.message:"Wallet connection failed.");}
    finally{setConnecting(false);}
  }

  async function authorize(){
    setBusy(true);
    try{if(!permitAddresses.length)throw new Error("No confidential contract available yet.");if(!sdk.signer)throw new Error("Wallet signer is not ready. Reconnect your wallet, wait a moment, and try again.");await grantPermit.mutateAsync(permitAddresses);setStatus("Decryption permit granted for the selected confidential token and payroll ledger.");}
    catch(e){setStatus(e instanceof Error?e.message:"Permit request failed.");}
    finally{setBusy(false);}
  }

  async function doMint(){
    if(!token||!sdk.signer||!address)return;
    setBusy(true);
    try{const amount=parseUnits("10",token.underlying.decimals);const tx=await sdk.signer.writeContract({address:token.tokenAddress,abi:mintAbi,functionName:"mint",args:[address,amount]});await sdk.provider.waitForTransactionReceipt(tx);setStatus("Minted 10 test "+token.underlying.symbol+". Shield it into your confidential balance next.");await queryClient.invalidateQueries();}
    catch(e){setStatus(e instanceof Error?e.message:"Test-token mint failed.");}
    finally{setBusy(false);}
  }

  async function doShield(){
    if(!token) return;
    setBusy(true);
    try{const amount=parseUnits(shieldAmount,token.underlying.decimals);if(amount<=0n)throw new Error("Enter a positive amount.");if(amount>MAX_U64)throw new Error("Amount exceeds the encrypted token uint64 range.");const result=await shield.mutateAsync({amount,approvalStrategy:"exact",onApprovalSubmitted:()=>setStatus("ERC-20 approval submitted…"),onShieldSubmitted:()=>setStatus("Shield transaction submitted…")});setStatus("Shielded successfully: "+result.txHash);await queryClient.invalidateQueries();}
    catch(e){setStatus(e instanceof Error?e.message:"Shield failed.");}
    finally{setBusy(false);}
  }

  async function doUnshield(){
    if(!token)return;
    setBusy(true);
    try{const amount=parseUnits(unshieldAmount,token.confidential.decimals);if(amount<=0n)throw new Error("Enter a positive amount.");if(amount>MAX_U64)throw new Error("Amount exceeds the encrypted token uint64 range.");const result=await unshield.mutateAsync({amount,onUnwrapSubmitted:()=>setStatus("Unwrap submitted…"),onFinalizing:()=>setStatus("Waiting for Zama decryption proof…"),onFinalizeSubmitted:()=>setStatus("Finalizing public USDC…")});setStatus("Unshield completed: "+result.txHash);await queryClient.invalidateQueries();}
    catch(e){setStatus(e instanceof Error?e.message:"Unshield failed.");}
    finally{setBusy(false);}
  }

  async function doPayout(){
    if(!token)return;
    setBusy(true);
    try{if(!isAddress(payoutRecipient))throw new Error("Enter a valid employee wallet address.");const amount=parseUnits(payoutAmount,token.confidential.decimals);if(amount<=0n)throw new Error("Enter a positive amount.");if(amount>MAX_U64)throw new Error("Amount exceeds the encrypted token uint64 range.");const result=await confidentialTransfer.mutateAsync({to:getAddress(payoutRecipient),amount,onEncryptComplete:()=>setStatus("Encrypting payout amount…"),onTransferSubmitted:()=>setStatus("Confidential payout submitted…")});setStatus("Confidential payroll payout confirmed: "+result.txHash);await queryClient.invalidateQueries();}
    catch(e){setStatus(e instanceof Error?e.message:"Confidential payout failed.");}
    finally{setBusy(false);}
  }

  async function openBatch(){
    if(!activePayrollAddress||!sdk.signer) return;
    setBusy(true);
    try{const id=keccak256(stringToHex(batchName.trim()));const tx=await sdk.signer.writeContract({address:activePayrollAddress,abi:payrollAbi,functionName:"openBatch",args:[id]});await sdk.provider.waitForTransactionReceipt(tx);const count=await publicClient.readContract({address:activePayrollAddress,abi:payrollAbi,functionName:"batchCount"});setBatchNumber(String(count));setStatus("Payroll batch opened: "+id);await queryClient.invalidateQueries();}
    catch(e){setStatus(e instanceof Error?e.message:"Could not open payroll batch.");}
    finally{setBusy(false);}
  }

  async function recordSalaries(){
    if(!activePayrollAddress||!sdk.signer||!address||!token)return;
    setBusy(true);
    try{
      if(!/^\d+$/.test(batchNumber)||BigInt(batchNumber)<=0n)throw new Error("Enter a valid payroll batch number.");
      const activeBatchId=batchIdQuery.data as Hex|undefined;
      if(!activeBatchId||activeBatchId===("0x"+"0".repeat(64)))throw new Error("Open a batch first, then select its batch number.");
      const rows=batchEntries.split(/\r?\n/).map(line=>line.trim()).filter(Boolean).map((line,index)=>{
        const parts=line.split(",").map(part=>part.trim());
        if(parts.length!==2)throw new Error("Line "+(index+1)+" must be wallet-address,amount.");
        if(!isAddress(parts[0]))throw new Error("Line "+(index+1)+" has an invalid employee wallet address.");
        const amount=parseUnits(parts[1],token.underlying.decimals);
        if(amount<=0n||amount>MAX_U64)throw new Error("Line "+(index+1)+" has an invalid salary amount.");
        return {employee:getAddress(parts[0]),amount};
      });
      if(rows.length===0)throw new Error("Add at least one employee and salary.");
      if(rows.length>25)throw new Error("A payroll transaction can contain at most 25 employees.");
      const unique=new Set(rows.map(row=>row.employee.toLowerCase()));
      if(unique.size!==rows.length)throw new Error("Each employee must appear only once in a batch submission.");
      const encrypted=await encrypt.mutateAsync({
        values:rows.map(row=>({value:row.amount,type:"euint64" as const})),
        contractAddress:activePayrollAddress,
        userAddress:address
      });
      const tx=await sdk.signer.writeContract({
        address:activePayrollAddress,
        abi:payrollAbi,
        functionName:"setEncryptedSalaries",
        args:[BigInt(batchNumber),activeBatchId,rows.map(row=>row.employee),encrypted.encryptedValues as Hex[],encrypted.inputProof as Hex]
      });
      setStatus("Encrypted batch submitted for "+rows.length+" employees. Waiting for confirmation…");
      await sdk.provider.waitForTransactionReceipt(tx);
      setStatus("Payroll batch confirmed for "+rows.length+" employees. Transaction: "+tx);
      setBatchEntries("");
      await queryClient.invalidateQueries();
    }catch(e){setStatus(e instanceof Error?e.message:"Could not record encrypted payroll batch.");}
    finally{setBusy(false);}
  }

  async function grantTotalAccess(){
    if(!activePayrollAddress||!sdk.signer)return;
    setBusy(true);
    try{if(!/^\d+$/.test(batchNumber)||BigInt(batchNumber)<=0n)throw new Error("Enter a valid payroll batch number.");const tx=await sdk.signer.writeContract({address:activePayrollAddress,abi:payrollAbi,functionName:"grantOwnerPayrollTotalAccess",args:[BigInt(batchNumber)]});await sdk.provider.waitForTransactionReceipt(tx);setTotalAccessBatch(batchNumber);setStatus("Owner ACL access granted for the encrypted aggregate. Decrypting requires a separate user permit.");await queryClient.invalidateQueries();}
    catch(e){setStatus(e instanceof Error?e.message:"Could not grant payroll total access.");}
    finally{setBusy(false);}
  }

  const onCorrectChain=chainId?.toLowerCase()===BSC_TESTNET_CHAIN_ID_HEX;
  const tokenPermitReady=!!hasTokenPermit;
  const payrollPermitReady=!!hasPayrollPermit;

  return <main className="shell">
    <header className="hero">
      <div className="eyebrow">ZAMA × BNB CHAIN · CONFIDENTIAL PAYROLL</div>
      <h1>Quiet<span>Payroll</span></h1>
      <p>A calmer way to run payroll. Salary records stay encrypted, payouts stay confidential, and access is always explicit.</p>
      <div className="hero-meta"><span><i className="live-dot"/> BNB Smart Chain Testnet</span><span>FHE-protected salary records</span><span>Private USDC payouts</span></div>
      <button className="primary" onClick={connectWallet} disabled={connecting}>{connecting?"Connecting…":address?"Reconnect wallet":"Connect wallet"}</button>
      {address&&<p className="wallet">{address} · {onCorrectChain?"Chain 97":"Wrong network"}</p>}
    </header>

    <nav className="quick-nav" aria-label="Dashboard sections">
      <a href="#overview">Overview</a><a href="#assets">Private balance</a><a href="#payouts">Payouts</a><a href="#payroll">Payroll ledger</a>
      <span className={address&&onCorrectChain?"connection connected":"connection"}>{address&&onCorrectChain?"Wallet connected":"Wallet not connected"}</span>
    </nav>

    <section className="overview-grid" id="overview" aria-label="Payroll overview">
      <article className="overview-card"><span>NETWORK</span><strong>{onCorrectChain?"BNB Testnet":"Awaiting network"}</strong><small>Chain ID 97</small></article>
      <article className="overview-card"><span>PAYROLL BATCHES</span><strong>{countQuery.data?.toString()??"—"}</strong><small>On-chain batch count</small></article>
      <article className="overview-card"><span>PRIVACY ACCESS</span><strong>{payrollPermitReady?"Authorized":"Protected"}</strong><small>{payrollPermitReady?"Decryption permit active":"Explicit permit required"}</small></article>
    </section>

    {!onCorrectChain&&<section className="notice"><strong>Connect to BNB Smart Chain Testnet.</strong><p>QuietPayroll uses Zama's BSC testnet preset and protocol contracts. Switch your wallet to chain ID 97.</p></section>}

    <section className="panel" id="assets">
      <div className="section-head"><div><div className="eyebrow">01 / CONFIDENTIAL ASSET</div><h2>Private payroll balance</h2></div><span className="tag">cUSDCMock</span></div>
      {pairsPending?<p>Loading Zama's BNB testnet token registry…</p>:pairsError?<p className="error">Could not read the confidential token wrapper registry.</p>:!tokenPairs.length?<p>No confidential token wrappers were found on this network.</p>:<>
        <label>Confidential token</label>
        <select value={token?.confidentialTokenAddress??""} onChange={e=>setSelectedToken(e.target.value as Address)}>{tokenPairs.map(p=><option key={p.confidentialTokenAddress} value={p.confidentialTokenAddress}>{p.confidential.symbol} · {p.underlying.symbol}</option>)}</select>
        <div className="balance"><span>Encrypted balance</span><strong>{!tokenPermitReady?"Authorize to view":balanceLoading?"Decrypting…":balanceError?"Unavailable":privateBalance!==undefined?formatUnits(privateBalance,token?.confidential.decimals??6):"—"} {token?.confidential.symbol}</strong></div>
        {!tokenPermitReady&&<button className="secondary" onClick={authorize} disabled={busy||!address}>Authorize private balance and payroll reads</button>}
        {tokenPermitReady&&<p className="success">Decryption permit active for the selected token.</p>}
        <div className="two-col">
          <div className="subpanel"><h3>Get test USDCMock</h3><p>Mint 10 mock tokens to this wallet on BNB testnet, then shield them.</p><button className="secondary" onClick={doMint} disabled={busy||!address||!onCorrectChain||!token}>Mint 10 test tokens</button><h3 style={{marginTop:18}}>Shield public USDC</h3><p>Convert public USDCMock into a confidential balance.</p><label>Amount</label><input value={shieldAmount} onChange={e=>setShieldAmount(e.target.value)} inputMode="decimal"/><button onClick={doShield} disabled={busy||!address||!onCorrectChain}>Shield USDC</button></div>
          <div className="subpanel"><h3>Unshield to public USDC</h3><p>Move confidential funds back to the public token.</p><label>Amount</label><input value={unshieldAmount} onChange={e=>setUnshieldAmount(e.target.value)} inputMode="decimal"/><button onClick={doUnshield} disabled={busy||!address||!onCorrectChain||!tokenPermitReady}>Unshield USDC</button></div>
        </div>
      </>}
    </section>

    <section className="panel" id="payouts">
      <div className="section-head"><div><div className="eyebrow">02 / PRIVATE PAYOUT</div><h2>Pay an employee</h2></div><span className="tag">Encrypted amount</span></div>
      <p>Transfers use Zama's confidential-token SDK. Recipient and amount remain encrypted in the token's on-chain balance state; wallet addresses and transaction timing remain public. This payout is a separate wallet-authorized transfer and is not automatically triggered by the salary ledger.</p>
      <label>Employee wallet address</label><input value={payoutRecipient} onChange={e=>setPayoutRecipient(e.target.value)} placeholder="0x…"/>
      <label>Amount ({token?.confidential.symbol??"cUSDC"})</label><input value={payoutAmount} onChange={e=>setPayoutAmount(e.target.value)} inputMode="decimal"/>
      <button onClick={doPayout} disabled={busy||!address||!onCorrectChain||!token||!tokenPermitReady}>Send confidential payout</button>
    </section>

    <section className="panel" id="payroll">
      <div className="section-head"><div><div className="eyebrow">03 / COMPANY WORKSPACE</div><h2>Payroll management</h2></div><span className="tag">Factory deployed instances</span></div>
      <p>Each company or subsidiary gets its own independent payroll contract. Create a workspace, select one you own, or open an existing payroll address if you are an employee.</p>
      <div className="company-workspace">
        <div className="subpanel"><h3>Create a company payroll</h3><p>Deploy a separate payroll contract for a company, subsidiary or business unit. Your connected wallet becomes its administrator.</p><label>Company or payroll name</label><input value={companyName} onChange={e=>setCompanyName(e.target.value)} maxLength={64} placeholder="e.g. Acme Nigeria Ltd"/><button onClick={createCompanyPayroll} disabled={busy||!address||!onCorrectChain||!FACTORY_ADDRESS||!companyName.trim()}>Create payroll workspace</button>{!FACTORY_ADDRESS&&<p className="meta">Factory address is not configured yet. Set NEXT_PUBLIC_FACTORY_ADDRESS after deploying the factory.</p>}</div>
        <div className="subpanel"><h3>Your company workspaces</h3>{!address?<p>Connect your wallet to view payrolls you own.</p>:ownedPayrollsQuery.isPending?<p>Loading your company workspaces…</p>:ownedPayrolls.length? <><label>Select payroll</label><select value={selectedPayroll??ownedPayrolls[0]} onChange={e=>{setSelectedPayroll(e.target.value as Address);setManualPayroll("");setBatchNumber("1");setTotalAccessBatch("");}}>{ownedPayrolls.map((item,i)=><option key={item} value={item}>Payroll {i+1} · {item.slice(0,8)}…{item.slice(-6)}</option>)}</select><p className="meta">{ownedPayrolls.length} payroll workspace{ownedPayrolls.length===1?"":"s"} registered to this wallet.</p></>:<p>No payroll workspaces found for this wallet yet.</p>}
          <label>Open a payroll by contract address</label><input value={manualPayroll} onChange={e=>setManualPayroll(e.target.value)} placeholder="0x…"/><button className="secondary" onClick={openExistingPayroll} disabled={!manualPayroll.trim()}>Open payroll workspace</button>
        </div>
      </div>
      {!activePayrollAddress?<div className="notice"><strong>Payroll contract not deployed yet.</strong><p>Deploy QuietPayroll to BNB testnet, then set NEXT_PUBLIC_FACTORY_ADDRESS in the Render environment (after factory deployment).. Confidential token payouts above are already wired to Zama's deployed cUSDCMock wrapper.</p></div>:<>
        <p>Only the payroll owner can open batches and write encrypted salary records. Employees can decrypt their own salary. The owner can separately authorize access to the encrypted aggregate.</p>
        <p className="meta">Contract: <a href={BSC_TESTNET_EXPLORER+"/address/"+activePayrollAddress} target="_blank" rel="noreferrer">{activePayrollAddress}</a></p>
        <p className="meta">Workspace: {companyNameQuery.data??(companyNameQuery.isError?"Existing payroll":"Loading company…")} · Owner: {ownerQuery.data??"Loading…"} · Batch count: {countQuery.data?.toString()??"—"}</p>
        {isOwner?<div className="two-col">
          <div className="subpanel"><h3>Open payroll batch</h3><label>Batch label</label><input value={batchName} onChange={e=>setBatchName(e.target.value)}/><button onClick={openBatch} disabled={busy||!onCorrectChain}>Open batch</button>{batchIdQuery.data&&<p className="meta">Batch #{batchNumber} opened · {String(batchIdQuery.data)}</p>}</div>
          <div className="subpanel"><h3>Encrypt payroll batch</h3><label>Batch number</label><input value={batchNumber} onChange={e=>setBatchNumber(e.target.value)} inputMode="numeric"/><p className="meta">Batch ID: {batchIdQuery.data?String(batchIdQuery.data):"Select an opened batch"}</p><label>Employees and salaries ({token?.underlying.symbol??"USDC"})</label><textarea value={batchEntries} onChange={e=>setBatchEntries(e.target.value)} rows={7} placeholder={"0xEmployeeAddress1,1000\n0xEmployeeAddress2,1250\n0xEmployeeAddress3,900"}/><p className="meta">One employee per line, wallet address then amount, separated by a comma. Up to 25 employees per transaction. Amounts are encrypted before submission.</p><button onClick={recordSalaries} disabled={busy||!onCorrectChain||!token||!batchIdQuery.data||!batchEntries.trim()}>Encrypt and submit batch</button></div>
        </div>:<div className="subpanel"><h3>Your salary record</h3><label>Payroll batch number</label><input value={batchNumber} onChange={e=>setBatchNumber(e.target.value)} inputMode="numeric"/>{hasSalaryQuery.data===true?payrollPermitReady?<p className="success">Your encrypted salary: {salaryDecrypt.isPending?"Decrypting…":(formatClearValue(salaryDecrypt.data?.[salaryHandle!],token?.underlying.decimals??6)??"Waiting for decryption")+" "+(token?.underlying.symbol??"USDC")}</p>:<button className="secondary" onClick={authorize} disabled={busy}>Authorize salary decryption</button>:<p>No salary record found for this wallet.</p>}</div>}
        {isOwner&&<div className="subpanel"><h3>Encrypted payroll total · Batch {batchNumber}</h3><p>The aggregate remains encrypted for this batch. The owner must explicitly grant ACL access, then authorize user decryption with a permit.</p><button className="secondary" onClick={grantTotalAccess} disabled={busy||!onCorrectChain}>Grant owner access to payroll total</button>{totalAccessBatch===batchNumber&&!payrollPermitReady&&<button className="secondary" onClick={authorize} disabled={busy}>Authorize payroll aggregate decryption</button>}{totalAccessBatch===batchNumber&&payrollPermitReady&&<p className="success">{totalDecrypt.isPending?"Decrypting aggregate…":(formatClearValue(totalDecrypt.data?.[totalHandle!],token?.underlying.decimals??6)??"Aggregate handle pending")+" "+(token?.underlying.symbol??"USDC")}</p>}</div>}
      </>}
    </section>

    {status&&<div className="status" role="status">{status}</div>}
    <footer><p>Prototype, not audited. BNB testnet only. Do not use real funds. FHE encrypts salary values and confidential token balances, but wallet addresses, contract calls and transaction timing remain public.</p><p>Powered by <a href="https://www.zama.org/" target="_blank" rel="noreferrer">Zama</a> · <a href="https://docs.zama.org/protocol/sdk" target="_blank" rel="noreferrer">Zama SDK</a></p></footer>
  </main>;
}
