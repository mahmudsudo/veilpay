import { expect } from "chai";
import { ethers } from "hardhat";

describe("QuietPayroll", function () {
  async function deploy() {
    const [owner, employee, secondEmployee, outsider] = await ethers.getSigners();
    const payroll = await ethers.deployContract("QuietPayroll", [owner.address, "Test Company"]);
    await payroll.waitForDeployment();
    return { payroll, owner, employee, secondEmployee, outsider };
  }

  it("assigns ownership to the deployer and starts with no batches", async function () {
    const { payroll, owner } = await deploy();
    expect(await payroll.owner()).to.equal(owner.address);
    expect(await payroll.batchCount()).to.equal(0n);
  });

  it("opens batches with public metadata only", async function () {
    const { payroll } = await deploy();
    const batchId = ethers.id("december-2026");
    await expect(payroll.openBatch(batchId))
      .to.emit(payroll, "PayrollBatchOpened")
      .withArgs(1n, batchId);
    expect(await payroll.batchCount()).to.equal(1n);
    expect(await payroll.batchIds(1)).to.equal(batchId);
  });

  it("restricts batch creation and salary writes to the owner", async function () {
    const { payroll, outsider, employee } = await deploy();
    await expect(payroll.connect(outsider).openBatch(ethers.id("unauthorized")))
      .to.be.revertedWithCustomError(payroll, "OnlyOwner");
    const batchId = ethers.id("approved-batch");
    await payroll.openBatch(batchId);
    await expect(
      payroll.connect(outsider).setEncryptedSalaries(1, batchId, [employee.address], [ethers.ZeroHash], "0x")
    ).to.be.revertedWithCustomError(payroll, "OnlyOwner");
  });

  it("rejects a mismatched batch identifier before parsing encrypted input", async function () {
    const { payroll, employee } = await deploy();
    await payroll.openBatch(ethers.id("approved-batch"));
    await expect(
      payroll.setEncryptedSalary(1, ethers.id("wrong-batch"), employee.address, ethers.ZeroHash, "0x")
    ).to.be.revertedWithCustomError(payroll, "InvalidBatch");
    await expect(
      payroll.setEncryptedSalaries(1, ethers.id("wrong-batch"), [employee.address], [ethers.ZeroHash], "0x")
    ).to.be.revertedWithCustomError(payroll, "InvalidBatch");
  });

  it("rejects empty, mismatched, and oversized batch inputs", async function () {
    const { payroll, employee } = await deploy();
    const batchId = ethers.id("validated-batch");
    await payroll.openBatch(batchId);
    await expect(payroll.setEncryptedSalaries(1, batchId, [], [], "0x"))
      .to.be.revertedWithCustomError(payroll, "InvalidBatchSize");
    await expect(payroll.setEncryptedSalaries(1, batchId, [employee.address], [], "0x"))
      .to.be.revertedWithCustomError(payroll, "InvalidBatchSize");
    const roster = Array.from({ length: 26 }, (_, i) => ethers.getAddress(ethers.zeroPadValue(ethers.toBeHex(i + 1), 20)));
    const handles = Array.from({ length: 26 }, () => ethers.ZeroHash);
    await expect(payroll.setEncryptedSalaries(1, batchId, roster, handles, "0x"))
      .to.be.revertedWithCustomError(payroll, "InvalidBatchSize");
  });

  it("rejects zero and duplicate employees before processing encrypted values", async function () {
    const { payroll, employee, secondEmployee } = await deploy();
    const batchId = ethers.id("roster-validation");
    await payroll.openBatch(batchId);
    await expect(
      payroll.setEncryptedSalaries(1, batchId, [ethers.ZeroAddress], [ethers.ZeroHash], "0x")
    ).to.be.revertedWithCustomError(payroll, "ZeroEmployee");
    await expect(
      payroll.setEncryptedSalaries(
        1,
        batchId,
        [employee.address, secondEmployee.address, employee.address],
        [ethers.ZeroHash, ethers.ZeroHash, ethers.ZeroHash],
        "0x"
      )
    ).to.be.revertedWithCustomError(payroll, "DuplicateEmployee");
  });

  it("does not expose a salary handle to an employee without a recorded entry", async function () {
    const { payroll, employee } = await deploy();
    await payroll.openBatch(ethers.id("empty-batch"));
    expect(await payroll.connect(employee).hasMySalary(1)).to.equal(false);
    await expect(payroll.connect(employee).myEncryptedSalary(1))
      .to.be.revertedWith("No salary recorded");
  });

  it("keeps batch metadata isolated", async function () {
    const { payroll } = await deploy();
    const first = ethers.id("batch-one");
    const second = ethers.id("batch-two");
    await payroll.openBatch(first);
    await payroll.openBatch(second);
    expect(await payroll.batchCount()).to.equal(2n);
    expect(await payroll.batchIds(1)).to.equal(first);
    expect(await payroll.batchIds(2)).to.equal(second);
  });
});
