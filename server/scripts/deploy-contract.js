const hre = require('hardhat');

async function main() {
  if (!process.env.DEPLOYER_PRIVATE_KEY) throw new Error('Set DEPLOYER_PRIVATE_KEY in server/.env before deploying.');
  const [deployer] = await hre.ethers.getSigners();
  console.log('Deploying AgriSettleXRegistry with:', deployer.address);
  const Factory = await hre.ethers.getContractFactory('AgriSettleXRegistry');
  const contract = await Factory.deploy();
  await contract.waitForDeployment();
  console.log('AgriSettleXRegistry deployed at:', await contract.getAddress());
  console.log('Network:', hre.network.name, 'Chain ID:', hre.network.config.chainId);
  console.log('Set AGRISETTLEX_CONTRACT_ADDRESS in server/.env to this address.');
}
main().catch(error => { console.error(error); process.exitCode = 1; });
