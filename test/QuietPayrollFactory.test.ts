import { expect } from "chai";
import { ethers } from "hardhat";

describe("QuietPayrollFactory", function () {
  async function deploy() {
    const [alice, bob, outsider] = await ethers.getSigners();
    const factory = await ethers.deployContract("QuietPayrollFactory");
    await factory.waitForDeployment();
    return { factory, alice, bob, outsider };
  }

  it("creates an independently owned payroll for the caller", async function () {
    const { factory, alice } = await deploy();
    await expect(factory.connect(alice).createPayroll("Acme Holdings"))
      .to.emit(factory, "PayrollCreated")
      .withArgs(alice.address, await factory.getAddress(), anyAddress, "Acme Holdings", 1n);
    const payrolls = await factory.getPayrollsByOwner(alice.address);
    expect(payrolls).to.have.length(1);
    const payroll = await ethers.getContractAt("QuietPayroll", payrolls[0]);
    expect(await payroll.owner()).to.equal(alice.address);
    expect(await payroll.factory()).to.equal(await factory.getAddress());
    expect(await payroll.companyName()).to.equal("Acme Holdings");
  });

  it("allows one company wallet to create multiple isolated payroll instances", async function () {
    const { factory, alice } = await deploy();
    await factory.connect(alice).createPayroll("Acme Nigeria");
    await factory.connect(alice).createPayroll("Acme Ghana");
    const payrolls = await factory.getPayrollsByOwner(alice.address);
    expect(payrolls).to.have.length(2);
    expect(payrolls[0]).not.to.equal(payrolls[1]);
    expect(await factory.payrollCount()).to.equal(2n);
  });

  it("keeps company registries separate", async function () {
    const { factory, alice, bob } = await deploy();
    await factory.connect(alice).createPayroll("Company A");
    await factory.connect(bob).createPayroll("Company B");
    expect(await factory.getPayrollsByOwner(alice.address)).to.have.length(1);
    expect(await factory.getPayrollsByOwner(bob.address)).to.have.length(1);
    expect(await factory.getAllPayrolls()).to.have.length(2);
  });

  it("rejects empty or oversized company names", async function () {
    const { factory, alice } = await deploy();
    await expect(factory.connect(alice).createPayroll("")).to.be.revertedWithCustomError(factory, "InvalidCompanyName");
    await expect(factory.connect(alice).createPayroll("x".repeat(65))).to.be.revertedWithCustomError(factory, "InvalidCompanyName");
  });

  it("does not give the factory or another wallet payroll ownership", async function () {
    const { factory, alice, outsider } = await deploy();
    await factory.connect(alice).createPayroll("Private Company");
    const [payrollAddress] = await factory.getPayrollsByOwner(alice.address);
    const payroll = await ethers.getContractAt("QuietPayroll", payrollAddress);
    expect(await payroll.owner()).to.equal(alice.address);
    await expect(payroll.connect(outsider).openBatch(ethers.id("unauthorized")))
      .to.be.revertedWithCustomError(payroll, "OnlyOwner");
  });
});

const anyAddress = (value: string) => ethers.isAddress(value);
