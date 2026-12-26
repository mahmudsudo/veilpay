import { ethers, network } from "hardhat";

async function main() {
  if (network.name !== "bscTestnet") {
    throw new Error("Refusing deployment outside bscTestnet. Use --network bscTestnet.");
  }
  const [deployer] = await ethers.getSigners();
  const payroll = await ethers.deployContract("QuietPayroll", [deployer.address, "Standalone Payroll"]);
  await payroll.waitForDeployment();
  console.log("QuietPayroll deployed to:", await payroll.getAddress());
  console.log("Deployer:", (await ethers.getSigners())[0].address);
  console.log("Chain:", network.name);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
