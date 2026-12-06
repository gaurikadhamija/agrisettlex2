require('dotenv').config();
require('@nomicfoundation/hardhat-ethers');

const accounts = process.env.DEPLOYER_PRIVATE_KEY ? [process.env.DEPLOYER_PRIVATE_KEY] : [];
module.exports = {
  solidity: '0.8.24',
  paths: { sources: './contracts', tests: './contract-tests', cache: './cache', artifacts: './artifacts' },
  networks: {
    polygonAmoy: {
      url: process.env.POLYGON_AMOY_RPC_URL || 'https://rpc-amoy.polygon.technology',
      chainId: 80002,
      accounts
    }
  }
};
