const hre = require('hardhat');

async function main() {
  const address = process.env.BLOCKCHAIN_OPERATOR_ADDRESS;
  const contractAddress = process.env.AGRISETTLEX_CONTRACT_ADDRESS;
  if (!address || !contractAddress) throw new Error('Set BLOCKCHAIN_OPERATOR_ADDRESS and AGRISETTLEX_CONTRACT_ADDRESS in server/.env.');
  const registry = await hre.ethers.getContractAt('AgriSettleXRegistry', contractAddress);
  const tx = await registry.setOperator(address, true);
  await tx.wait();
  console.log('Authorised backend operator:', address);
  console.log('Transaction:', tx.hash);
}
main().catch(error => { console.error(error); process.exitCode = 1; });
