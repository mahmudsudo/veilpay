import { ethers, network } from "hardhat";

async function main() {
  if (network.name !== "bscTestnet") {
    throw new Error("Refusing deployment outside bscTestnet. Use --network bscTestnet.");
  }
  const factory = await ethers.deployContract("QuietPayrollFactory");
  await factory.waitForDeployment();
  console.log("QuietPayrollFactory deployed to:", await factory.getAddress());
  console.log("Deployer:", (await ethers.getSigners())[0].address);
  console.log("Chain:", network.name);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
