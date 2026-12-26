// SPDX-License-Identifier: BSD-3-Clause-Clear
pragma solidity ^0.8.24;

import {QuietPayroll} from "./QuietPayroll.sol";

/**
 * @title QuietPayrollFactory
 * @notice Creates and indexes independent company payroll contracts.
 * @dev The factory has no administrative access to deployed payroll instances.
 */
contract QuietPayrollFactory {
    address[] private _allPayrolls;
    mapping(address owner => address[] payrolls) private _payrollsByOwner;

    event PayrollCreated(
        address indexed owner,
        address indexed factory,
        address indexed payroll,
        string companyName,
        uint256 payrollNumber
    );

    error InvalidCompanyName();

    function createPayroll(string calldata companyName) external returns (address payrollAddress) {
        uint256 nameLength = bytes(companyName).length;
        if (nameLength == 0 || nameLength > 64) revert InvalidCompanyName();

        QuietPayroll payroll = new QuietPayroll(msg.sender, companyName);
        payrollAddress = address(payroll);

        _allPayrolls.push(payrollAddress);
        _payrollsByOwner[msg.sender].push(payrollAddress);

        emit PayrollCreated(msg.sender, address(this), payrollAddress, companyName, _allPayrolls.length);
    }

    function payrollCount() external view returns (uint256) {
        return _allPayrolls.length;
    }

    function getPayrollsByOwner(address owner) external view returns (address[] memory) {
        return _payrollsByOwner[owner];
    }

    function getAllPayrolls() external view returns (address[] memory) {
        return _allPayrolls;
    }
}
