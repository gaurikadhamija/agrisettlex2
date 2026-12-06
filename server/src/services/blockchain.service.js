'use strict';
const { ethers } = require('ethers');
const env = require('../config/env');
const HttpError = require('../utils/http-error');

const ABI = [
  'function owner() external view returns (address)',
  'function operators(address account) external view returns (bool)',
  'function recordCount() external view returns (uint256)',
  'function anchorDocument(bytes32 documentHash, string entityType, string entityId) external returns (uint256)',
  'function verifyDocument(bytes32 documentHash) external view returns (bool)',
  'function recordWorkflowEvent(bytes32 eventHash, string entityType, string entityId, string eventType) external',
  'function verifyWorkflowEvent(bytes32 eventHash) external view returns (bool)',
  'event OperatorUpdated(address indexed operator, bool enabled)',
  'event DocumentAnchored(uint256 indexed recordId, bytes32 indexed documentHash, string entityType, string entityId, address indexed actor)',
  'event WorkflowEventRecorded(bytes32 indexed eventHash, string entityType, string entityId, string eventType, address indexed actor)',
];

const EXPLORER_BASE = 'https://amoy.polygonscan.com';
const CONFIRMATIONS = Math.max(1, Number(process.env.BLOCKCHAIN_CONFIRMATIONS || 2));

function explorerTxUrl(txHash) {
  return txHash ? `${EXPLORER_BASE}/tx/${txHash}` : null;
}

function explorerAddressUrl(address) {
  return address ? `${EXPLORER_BASE}/address/${address}` : null;
}

function getOperatorAddressSafe() {
  if (!env.blockchainPrivateKey) return null;
  try {
    return new ethers.Wallet(env.blockchainPrivateKey).address;
  } catch {
    return null;
  }
}

function isValidAddress(addr) {
  return Boolean(addr && ethers.isAddress(addr));
}

function createProvider() {
  if (!env.polygonRpcUrl) {
    throw new HttpError(503, 'POLYGON_AMOY_RPC_URL is not configured.');
  }
  try {
    const network = new ethers.Network('polygon-amoy', env.polygonChainId);
    return new ethers.JsonRpcProvider(env.polygonRpcUrl, network, {
      staticNetwork: network,
      cacheTimeout: -1,
    });
  } catch {
    throw new HttpError(503, 'Unable to initialize the Polygon Amoy RPC provider. Check POLYGON_AMOY_RPC_URL.');
  }
}

function getProvider() {
  if (!isValidAddress(env.contractAddress)) {
    throw new HttpError(
      503,
      'Blockchain verification is not configured. Deploy AgriSettleXRegistry and set a valid AGRISETTLEX_CONTRACT_ADDRESS.'
    );
  }
  return createProvider();
}

async function assertContractDeployed(provider) {
  try {
    const code = await Promise.race([
      provider.getCode(env.contractAddress),
      new Promise((_, reject) => setTimeout(() => reject(new Error('RPC_TIMEOUT')), 8000)),
    ]);
    if (!code || code === '0x') {
      throw new HttpError(
        503,
        `No contract bytecode found at ${env.contractAddress} on chain ${env.polygonChainId}. Deploy AgriSettleXRegistry first.`
      );
    }
  } catch (err) {
    if (err instanceof HttpError) throw err;
    throw mapBlockchainError(err);
  }
}

function getReadContract(providerOverride) {
  const provider = providerOverride || getProvider();
  return new ethers.Contract(env.contractAddress, ABI, provider);
}

function getWriteContract() {
  if (!env.blockchainPrivateKey) {
    throw new HttpError(
      503,
      'Blockchain writes are not configured. Set BLOCKCHAIN_PRIVATE_KEY for the backend operator wallet.'
    );
  }
  const provider = getProvider();
  let wallet;
  try {
    wallet = new ethers.Wallet(env.blockchainPrivateKey, provider);
  } catch {
    throw new HttpError(503, 'BLOCKCHAIN_PRIVATE_KEY is invalid. Configure a valid testnet private key.');
  }
  return {
    provider,
    wallet,
    contract: new ethers.Contract(env.contractAddress, ABI, wallet),
  };
}

function mapBlockchainError(err) {
  if (err instanceof HttpError) return err;
  const msg = String(err?.reason || err?.shortMessage || err?.message || '');
  const lower = msg.toLowerCase();

  if (lower.includes('hash already anchored')) {
    return new HttpError(409, 'This document fingerprint is already anchored on-chain.');
  }
  if (lower.includes('event already recorded')) {
    return new HttpError(409, 'This workflow event fingerprint is already recorded on-chain.');
  }
  if (lower.includes('not an authorised operator') || lower.includes('not an authorized operator')) {
    return new HttpError(
      403,
      'Backend operator wallet is not authorized on AgriSettleXRegistry. Run authorize-operator.js.'
    );
  }
  if (lower.includes('empty document hash') || lower.includes('empty event hash') || lower.includes('missing entity')) {
    return new HttpError(400, msg);
  }
  if (err?.code === 'INSUFFICIENT_FUNDS' || lower.includes('insufficient funds')) {
    return new HttpError(502, 'Insufficient Polygon Amoy test POL in the backend operator wallet for gas.');
  }
  if (
    err?.code === 'NETWORK_ERROR' ||
    err?.code === 'TIMEOUT' ||
    err?.code === 'SERVER_ERROR' ||
    msg === 'RPC_TIMEOUT' ||
    lower.includes('failed to fetch') ||
    lower.includes('could not detect network') ||
    lower.includes('econnrefused') ||
    lower.includes('enotfound')
  ) {
    return new HttpError(503, 'Polygon Amoy RPC endpoint is unreachable or timed out. Check POLYGON_AMOY_RPC_URL.');
  }
  if (err?.code === 'CALL_EXCEPTION') {
    return new HttpError(502, `Smart contract call reverted: ${err.reason || err.shortMessage || 'execution reverted'}`);
  }
  return new HttpError(502, msg || 'Blockchain transaction failed.');
}

async function waitForConfirmation(tx) {
  try {
    const receipt = await tx.wait(CONFIRMATIONS);
    if (!receipt || receipt.status !== 1) {
      const revertErr = new HttpError(502, 'The blockchain transaction reverted or was not confirmed successfully.');
      revertErr.transactionHash = receipt?.hash || tx.hash || null;
      throw revertErr;
    }
    const txHash = receipt.hash || tx.hash;
    return {
      transactionHash: txHash,
      blockNumber: Number(receipt.blockNumber),
      contractAddress: env.contractAddress,
      chainId: env.polygonChainId,
      confirmations: CONFIRMATIONS,
      explorerUrl: explorerTxUrl(txHash),
    };
  } catch (err) {
    const mapped = mapBlockchainError(err);
    if (tx?.hash && !mapped.transactionHash) {
      mapped.transactionHash = tx.hash;
    }
    throw mapped;
  }
}

async function getBlockchainStatus() {
  const hasContractAddress = isValidAddress(env.contractAddress);
  const operatorAddress = getOperatorAddressSafe();
  const hasOperatorWallet = Boolean(operatorAddress);
  const configured = Boolean(hasContractAddress && hasOperatorWallet);

  const base = {
    network: 'Polygon Amoy',
    chainId: env.polygonChainId,
    contractAddress: env.contractAddress || null,
    contractAddressValid: hasContractAddress,
    operatorAddress,
    hasOperatorWallet,
    configured,
    contractDeployed: false,
    rpcConnected: false,
    operatorAuthorized: null,
    latestBlock: null,
    onChainRecordCount: null,
    explorer: EXPLORER_BASE,
    contractExplorerUrl: hasContractAddress ? explorerAddressUrl(env.contractAddress) : null,
    statusMessage: '',
    connectionError: null,
  };

  if (!hasContractAddress) {
    base.statusMessage = !env.contractAddress
      ? 'Contract not configured. Deploy AgriSettleXRegistry and set AGRISETTLEX_CONTRACT_ADDRESS.'
      : 'AGRISETTLEX_CONTRACT_ADDRESS is not a valid EVM address.';
    return base;
  }

  try {
    const provider = createProvider();
    const timeout = new Promise((_, reject) => setTimeout(() => reject(new Error('RPC_TIMEOUT')), 5000));
    const [blockNumber, code] = await Promise.race([
      Promise.all([provider.getBlockNumber(), provider.getCode(env.contractAddress)]),
      timeout,
    ]);

    base.rpcConnected = true;
    base.latestBlock = Number(blockNumber);
    base.contractDeployed = Boolean(code && code !== '0x');

    if (!base.contractDeployed) {
      base.statusMessage = `Connected to Polygon Amoy (block #${blockNumber}), but no contract bytecode exists at ${env.contractAddress}.`;
      return base;
    }

    const contract = getReadContract(provider);
    const readJobs = [contract.recordCount()];
    if (operatorAddress) {
      readJobs.push(contract.owner(), contract.operators(operatorAddress));
    }
    const [count, ownerAddr, isOp] = await Promise.race([Promise.all(readJobs), timeout]);
    base.onChainRecordCount = Number(count);

    if (operatorAddress) {
      base.operatorAuthorized = Boolean(
        isOp || (ownerAddr && ownerAddr.toLowerCase() === operatorAddress.toLowerCase())
      );
      if (!base.operatorAuthorized) {
        base.statusMessage =
          'Contract deployed, but the backend operator wallet is not authorized. Run authorize-operator.js.';
      } else {
        base.statusMessage = 'Connected to Polygon Amoy · Contract deployed and backend operator authorized.';
      }
    } else {
      base.statusMessage =
        'Contract deployed (read-only verification active). Set BLOCKCHAIN_PRIVATE_KEY to enable writes.';
    }
    return base;
  } catch (err) {
    const mapped = mapBlockchainError(err);
    base.connectionError = mapped.message;
    base.statusMessage = mapped.message;
    return base;
  }
}

async function anchorDocument(hash, entityType, entityId) {
  const { provider, wallet, contract } = getWriteContract();
  await assertContractDeployed(provider);
  try {
    const [ownerAddr, isOp, alreadyExists] = await Promise.all([
      contract.owner(),
      contract.operators(wallet.address),
      contract.verifyDocument(hash),
    ]);
    if (!isOp && ownerAddr.toLowerCase() !== wallet.address.toLowerCase()) {
      throw new HttpError(
        403,
        `Operator wallet ${wallet.address} is not authorized on AgriSettleXRegistry. Run authorize-operator.js.`
      );
    }
    if (alreadyExists) {
      throw new HttpError(409, 'This document fingerprint is already anchored on-chain.');
    }
    const tx = await contract.anchorDocument(hash, entityType, entityId);
    return await waitForConfirmation(tx);
  } catch (err) {
    throw mapBlockchainError(err);
  }
}

async function verifyDocument(hash) {
  const provider = getProvider();
  await assertContractDeployed(provider);
  try {
    const contract = getReadContract(provider);
    return Boolean(await contract.verifyDocument(hash));
  } catch (err) {
    throw mapBlockchainError(err);
  }
}

async function recordWorkflowEvent(eventHash, entityType, entityId, eventType) {
  const { provider, wallet, contract } = getWriteContract();
  await assertContractDeployed(provider);
  try {
    const [ownerAddr, isOp, alreadyExists] = await Promise.all([
      contract.owner(),
      contract.operators(wallet.address),
      contract.verifyWorkflowEvent(eventHash),
    ]);
    if (!isOp && ownerAddr.toLowerCase() !== wallet.address.toLowerCase()) {
      throw new HttpError(
        403,
        `Operator wallet ${wallet.address} is not authorized on AgriSettleXRegistry. Run authorize-operator.js.`
      );
    }
    if (alreadyExists) {
      throw new HttpError(409, 'This workflow event fingerprint is already recorded on-chain.');
    }
    const tx = await contract.recordWorkflowEvent(eventHash, entityType, entityId, eventType);
    return await waitForConfirmation(tx);
  } catch (err) {
    throw mapBlockchainError(err);
  }
}

async function verifyWorkflowEvent(eventHash) {
  const provider = getProvider();
  await assertContractDeployed(provider);
  try {
    const contract = getReadContract(provider);
    return Boolean(await contract.verifyWorkflowEvent(eventHash));
  } catch (err) {
    throw mapBlockchainError(err);
  }
}

module.exports = {
  ABI,
  EXPLORER_BASE,
  explorerTxUrl,
  explorerAddressUrl,
  getBlockchainStatus,
  anchorDocument,
  verifyDocument,
  recordWorkflowEvent,
  verifyWorkflowEvent,
  mapBlockchainError,
};
