// SPDX-License-Identifier: BSD-3-Clause-Clear
pragma solidity ^0.8.24;

import {FHE, euint64, externalEuint64} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaBscConfig} from "@fhevm/solidity/config/ZamaConfig.sol";

/**
 * @title QuietPayroll
 * @notice Batch-scoped confidential salary ledger. Employee addresses and
 * batch membership are public; salary values and each batch total are encrypted.
 * @dev Records encrypted amounts only. It does not transfer tokens or prove
 * payroll funding. Unaudited hackathon prototype.
 */
contract QuietPayroll is ZamaBscConfig {
    address public immutable owner;
    address public immutable factory;
    string public companyName;
    uint256 public batchCount;

    mapping(uint256 batchNumber => bytes32 batchId) public batchIds;
    mapping(uint256 batchNumber => mapping(address employee => euint64 salary)) private _salary;
    mapping(uint256 batchNumber => mapping(address employee => bool exists)) private _hasSalary;
    mapping(uint256 batchNumber => euint64 total) private _encryptedPayrollTotal;
    mapping(uint256 batchNumber => bool exists) private _hasPayrollTotal;

    event PayrollBatchOpened(uint256 indexed batchNumber, bytes32 indexed batchId);
    event PayrollTotalAccessGranted(address indexed owner, uint256 indexed batchNumber);
    event PayrollEntryRecorded(
        uint256 indexed batchNumber,
        bytes32 indexed batchId,
        address indexed employee,
        bytes32 encryptedSalaryHandle
    );

    error OnlyOwner();
    error ZeroEmployee();
    error InvalidBatch();
    error NoPayrollTotal();
    error InvalidBatchSize();
    error DuplicateEmployee();

    modifier onlyOwner() {
        if (msg.sender != owner) revert OnlyOwner();
        _;
    }

    constructor(address initialOwner, string memory initialCompanyName) {
        if (initialOwner == address(0)) revert ZeroEmployee();
        require(bytes(initialCompanyName).length > 0, "Company name required");
        require(bytes(initialCompanyName).length <= 64, "Company name too long");
        owner = initialOwner;
        factory = msg.sender;
        companyName = initialCompanyName;
    }

    function openBatch(bytes32 batchId) external onlyOwner returns (uint256 number) {
        number = ++batchCount;
        batchIds[number] = batchId;
        emit PayrollBatchOpened(number, batchId);
    }

    /**
     * @notice Set or replace one employee's encrypted salary within a batch.
     * @dev The aggregate is scoped to the same batch; prior batches are unchanged.
     */
    function setEncryptedSalary(
        uint256 batchNumber,
        bytes32 batchId,
        address employee,
        externalEuint64 encryptedAmount,
        bytes calldata inputProof
    ) external onlyOwner returns (euint64 salaryHandle) {
        if (batchNumber == 0 || batchNumber > batchCount || batchIds[batchNumber] != batchId) {
            revert InvalidBatch();
        }
        return _recordEncryptedSalary(batchNumber, batchId, employee, encryptedAmount, inputProof);
    }

    /**
     * @notice Record up to 25 employee salaries from one packed encrypted input.
     * @dev Every value is encrypted client-side; the shared input proof is verified
     *      independently for each handle. Duplicate employees are rejected.
     */
    function setEncryptedSalaries(
        uint256 batchNumber,
        bytes32 batchId,
        address[] calldata employees,
        externalEuint64[] calldata encryptedAmounts,
        bytes calldata inputProof
    ) external onlyOwner {
        if (batchNumber == 0 || batchNumber > batchCount || batchIds[batchNumber] != batchId) {
            revert InvalidBatch();
        }

        uint256 length = employees.length;
        if (length == 0 || length > 25 || length != encryptedAmounts.length) {
            revert InvalidBatchSize();
        }

        // Validate the complete roster before invoking any FHE operation.
        for (uint256 i = 0; i < length; i++) {
            address employee = employees[i];
            if (employee == address(0)) revert ZeroEmployee();
            for (uint256 j = 0; j < i; j++) {
                if (employees[j] == employee) revert DuplicateEmployee();
            }
        }

        for (uint256 i = 0; i < length; i++) {
            _recordEncryptedSalary(batchNumber, batchId, employees[i], encryptedAmounts[i], inputProof);
        }
    }

    function _recordEncryptedSalary(
        uint256 batchNumber,
        bytes32 batchId,
        address employee,
        externalEuint64 encryptedAmount,
        bytes calldata inputProof
    ) private returns (euint64 newSalary) {
        if (employee == address(0)) revert ZeroEmployee();

        newSalary = FHE.fromExternal(encryptedAmount, inputProof);
        FHE.allowThis(newSalary);
        FHE.allow(newSalary, employee);

        euint64 total = _hasPayrollTotal[batchNumber]
            ? _encryptedPayrollTotal[batchNumber]
            : FHE.asEuint64(0);
        if (_hasSalary[batchNumber][employee]) {
            total = FHE.sub(total, _salary[batchNumber][employee]);
        }
        _encryptedPayrollTotal[batchNumber] = FHE.add(total, newSalary);
        _hasPayrollTotal[batchNumber] = true;
        FHE.allowThis(_encryptedPayrollTotal[batchNumber]);

        _salary[batchNumber][employee] = newSalary;
        _hasSalary[batchNumber][employee] = true;

        emit PayrollEntryRecorded(batchNumber, batchId, employee, euint64.unwrap(newSalary));
    }

    function myEncryptedSalary(uint256 batchNumber) external view returns (euint64) {
        if (batchNumber == 0 || batchNumber > batchCount) revert InvalidBatch();
        require(_hasSalary[batchNumber][msg.sender], "No salary recorded");
        return _salary[batchNumber][msg.sender];
    }

    function hasMySalary(uint256 batchNumber) external view returns (bool) {
        if (batchNumber == 0 || batchNumber > batchCount) return false;
        return _hasSalary[batchNumber][msg.sender];
    }

    /**
     * @notice Grant the owner ACL access to one batch's encrypted payroll total.
     * @dev Explicit and auditable; the total remains encrypted on-chain.
     */
    function grantOwnerPayrollTotalAccess(uint256 batchNumber) external onlyOwner returns (euint64) {
        if (batchNumber == 0 || batchNumber > batchCount || !_hasPayrollTotal[batchNumber]) {
            revert NoPayrollTotal();
        }
        FHE.allow(_encryptedPayrollTotal[batchNumber], msg.sender);
        emit PayrollTotalAccessGranted(msg.sender, batchNumber);
        return _encryptedPayrollTotal[batchNumber];
    }

    function ownerEncryptedPayrollTotal(uint256 batchNumber) external view onlyOwner returns (euint64) {
        if (batchNumber == 0 || batchNumber > batchCount || !_hasPayrollTotal[batchNumber]) {
            revert NoPayrollTotal();
        }
        return _encryptedPayrollTotal[batchNumber];
    }
}
