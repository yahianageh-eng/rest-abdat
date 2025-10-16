/**
 * Staff Management and Payroll Module
 * Handles employee data, attendance tracking, shift management, and payroll calculations
 */

class StaffManager {
    constructor(dbManager, authManager) {
        this.db = dbManager;
        this.auth = authManager;
        this.roles = ['manager', 'chef', 'server', 'cashier', 'cleaner', 'delivery'];
        this.shiftTypes = ['morning', 'afternoon', 'evening', 'night', 'split'];
        this.payTypes = ['hourly', 'salary', 'commission'];
    }

    async addEmployee(employeeData) {
        if (!this.auth.hasPermission('*') && !this.auth.canAccess('payroll', 'create')) {
            throw new Error('Insufficient permissions to add employees');
        }

        const employee = {
            ...employeeData,
            id: undefined,
            employeeId: await this.generateEmployeeId(),
            createdAt: new Date().toISOString(),
            createdBy: this.auth.getCurrentUser().id,
            status: 'active',
            totalHours: 0,
            totalPay: 0,
            attendanceLog: [],
            shifts: [],
            performanceRating: 0,
            lastClockIn: null,
            lastClockOut: null,
            currentlyClocked: false
        };

        const staffId = await this.db.add('staff', employee);
        
        await this.auth.logAction(
            this.auth.getCurrentUser().id,
            'STAFF_ADD',
            `Added employee: ${employee.name} (${employee.employeeId}) - ${employee.role}`
        );

        return staffId;
    }

    async updateEmployee(staffId, updates) {
        if (!this.auth.hasPermission('*') && !this.auth.canAccess('payroll', 'update')) {
            throw new Error('Insufficient permissions to update employees');
        }

        const existingEmployee = await this.db.get('staff', staffId);
        if (!existingEmployee) {
            throw new Error('Employee not found');
        }

        const updatedEmployee = {
            ...existingEmployee,
            ...updates,
            updatedAt: new Date().toISOString(),
            updatedBy: this.auth.getCurrentUser().id
        };

        await this.db.update('staff', updatedEmployee);
        
        await this.auth.logAction(
            this.auth.getCurrentUser().id,
            'STAFF_UPDATE',
            `Updated employee: ${updatedEmployee.name} (${updatedEmployee.employeeId})`
        );

        return updatedEmployee;
    }

    async deactivateEmployee(staffId, reason = '') {
        if (!this.auth.hasPermission('*')) {
            throw new Error('Insufficient permissions to deactivate employees');
        }

        const employee = await this.db.get('staff', staffId);
        if (!employee) {
            throw new Error('Employee not found');
        }

        const updatedEmployee = {
            ...employee,
            status: 'inactive',
            deactivatedAt: new Date().toISOString(),
            deactivatedBy: this.auth.getCurrentUser().id,
            deactivationReason: reason
        };

        await this.db.update('staff', updatedEmployee);
        
        await this.auth.logAction(
            this.auth.getCurrentUser().id,
            'STAFF_DEACTIVATE',
            `Deactivated employee: ${employee.name} (${employee.employeeId}). Reason: ${reason}`
        );

        return updatedEmployee;
    }

    async clockIn(staffId, location = '') {
        const employee = await this.db.get('staff', staffId);
        if (!employee) {
            throw new Error('Employee not found');
        }

        if (employee.currentlyClocked) {
            throw new Error('Employee is already clocked in');
        }

        const clockInTime = new Date().toISOString();
        
        const attendanceEntry = {
            date: new Date().toISOString().split('T')[0],
            clockIn: clockInTime,
            clockOut: null,
            location: location,
            hoursWorked: 0,
            breaks: [],
            notes: ''
        };

        const attendanceLog = [...(employee.attendanceLog || []), attendanceEntry];

        const updatedEmployee = {
            ...employee,
            currentlyClocked: true,
            lastClockIn: clockInTime,
            attendanceLog
        };

        await this.db.update('staff', updatedEmployee);
        
        await this.auth.logAction(
            this.auth.getCurrentUser().id,
            'STAFF_CLOCK_IN',
            `${employee.name} (${employee.employeeId}) clocked in at ${location}`
        );

        return updatedEmployee;
    }

    async clockOut(staffId, notes = '') {
        const employee = await this.db.get('staff', staffId);
        if (!employee) {
            throw new Error('Employee not found');
        }

        if (!employee.currentlyClocked) {
            throw new Error('Employee is not currently clocked in');
        }

        const clockOutTime = new Date().toISOString();
        const attendanceLog = [...employee.attendanceLog];
        const lastEntry = attendanceLog[attendanceLog.length - 1];
        
        if (lastEntry && !lastEntry.clockOut) {
            const clockInTime = new Date(lastEntry.clockIn);
            const clockOutTimeObj = new Date(clockOutTime);
            const hoursWorked = (clockOutTimeObj - clockInTime) / (1000 * 60 * 60);
            
            lastEntry.clockOut = clockOutTime;
            lastEntry.hoursWorked = parseFloat(hoursWorked.toFixed(2));
            lastEntry.notes = notes;
        }

        const totalHours = (employee.totalHours || 0) + (lastEntry?.hoursWorked || 0);

        const updatedEmployee = {
            ...employee,
            currentlyClocked: false,
            lastClockOut: clockOutTime,
            attendanceLog,
            totalHours: parseFloat(totalHours.toFixed(2))
        };

        await this.db.update('staff', updatedEmployee);
        
        await this.auth.logAction(
            this.auth.getCurrentUser().id,
            'STAFF_CLOCK_OUT',
            `${employee.name} (${employee.employeeId}) clocked out. Hours worked: ${lastEntry?.hoursWorked || 0}`
        );

        return updatedEmployee;
    }

    async recordBreak(staffId, breakType = 'break', duration = 30) {
        const employee = await this.db.get('staff', staffId);
        if (!employee) {
            throw new Error('Employee not found');
        }

        if (!employee.currentlyClocked) {
            throw new Error('Employee must be clocked in to record breaks');
        }

        const attendanceLog = [...employee.attendanceLog];
        const currentEntry = attendanceLog[attendanceLog.length - 1];
        
        if (currentEntry && !currentEntry.clockOut) {
            const breakRecord = {
                type: breakType,
                start: new Date().toISOString(),
                duration: duration,
                notes: ''
            };
            
            currentEntry.breaks = [...(currentEntry.breaks || []), breakRecord];
        }

        const updatedEmployee = {
            ...employee,
            attendanceLog
        };

        await this.db.update('staff', updatedEmployee);
        
        await this.auth.logAction(
            this.auth.getCurrentUser().id,
            'STAFF_BREAK',
            `${employee.name} (${employee.employeeId}) took ${breakType} for ${duration} minutes`
        );

        return updatedEmployee;
    }

    async scheduleShift(staffId, shiftData) {
        if (!this.auth.hasPermission('*') && !this.auth.canAccess('payroll', 'schedule')) {
            throw new Error('Insufficient permissions to schedule shifts');
        }

        const employee = await this.db.get('staff', staffId);
        if (!employee) {
            throw new Error('Employee not found');
        }

        const shift = {
            id: Date.now() + Math.random(),
            date: shiftData.date,
            startTime: shiftData.startTime,
            endTime: shiftData.endTime,
            shiftType: shiftData.shiftType,
            position: shiftData.position || employee.role,
            scheduledBy: this.auth.getCurrentUser().id,
            scheduledAt: new Date().toISOString(),
            status: 'scheduled'
        };

        const shifts = [...(employee.shifts || []), shift];

        const updatedEmployee = {
            ...employee,
            shifts
        };

        await this.db.update('staff', updatedEmployee);
        
        await this.auth.logAction(
            this.auth.getCurrentUser().id,
            'SHIFT_SCHEDULE',
            `Scheduled shift for ${employee.name} on ${shift.date} (${shift.startTime} - ${shift.endTime})`
        );

        return updatedEmployee;
    }

    async calculatePayroll(staffId, payPeriodStart, payPeriodEnd) {
        if (!this.auth.hasPermission('*') && !this.auth.canAccess('payroll', 'calculate')) {
            throw new Error('Insufficient permissions to calculate payroll');
        }

        const employee = await this.db.get('staff', staffId);
        if (!employee) {
            throw new Error('Employee not found');
        }

        const startDate = new Date(payPeriodStart);
        const endDate = new Date(payPeriodEnd);
        
        // Get attendance records for the pay period
        const periodAttendance = (employee.attendanceLog || []).filter(entry => {
            const entryDate = new Date(entry.date);
            return entryDate >= startDate && entryDate <= endDate;
        });

        let regularHours = 0;
        let overtimeHours = 0;
        const dailyHours = {};

        // Calculate hours worked
        periodAttendance.forEach(entry => {
            if (entry.hoursWorked) {
                const date = entry.date;
                dailyHours[date] = (dailyHours[date] || 0) + entry.hoursWorked;
            }
        });

        // Calculate regular and overtime hours (over 8 hours per day or 40 per week)
        Object.values(dailyHours).forEach(hours => {
            if (hours > 8) {
                regularHours += 8;
                overtimeHours += hours - 8;
            } else {
                regularHours += hours;
            }
        });

        const totalHours = regularHours + overtimeHours;
        const weeklyOvertimeThreshold = 40;
        
        if (totalHours > weeklyOvertimeThreshold) {
            const weeklyOvertime = totalHours - weeklyOvertimeThreshold;
            regularHours = Math.max(0, regularHours - weeklyOvertime);
            overtimeHours += weeklyOvertime;
        }

        // Calculate pay
        const hourlyRate = employee.hourlyRate || 15;
        const overtimeRate = hourlyRate * 1.5;
        
        const regularPay = regularHours * hourlyRate;
        const overtimePay = overtimeHours * overtimeRate;
        const grossPay = regularPay + overtimePay;
        
        // Calculate deductions (simplified)
        const taxRate = 0.22; // 22% combined tax rate
        const taxes = grossPay * taxRate;
        const netPay = grossPay - taxes;

        // Add bonus if applicable
        const bonus = employee.bonus || 0;
        const totalPay = netPay + bonus;

        const payrollRecord = {
            employeeId: staffId,
            employeeName: employee.name,
            payPeriodStart,
            payPeriodEnd,
            regularHours: parseFloat(regularHours.toFixed(2)),
            overtimeHours: parseFloat(overtimeHours.toFixed(2)),
            totalHours: parseFloat(totalHours.toFixed(2)),
            hourlyRate,
            overtimeRate,
            regularPay: parseFloat(regularPay.toFixed(2)),
            overtimePay: parseFloat(overtimePay.toFixed(2)),
            grossPay: parseFloat(grossPay.toFixed(2)),
            taxes: parseFloat(taxes.toFixed(2)),
            bonus,
            netPay: parseFloat(netPay.toFixed(2)),
            totalPay: parseFloat(totalPay.toFixed(2)),
            calculatedAt: new Date().toISOString(),
            calculatedBy: this.auth.getCurrentUser().id,
            status: 'calculated'
        };

        await this.auth.logAction(
            this.auth.getCurrentUser().id,
            'PAYROLL_CALCULATE',
            `Calculated payroll for ${employee.name}: $${totalPay} (${totalHours} hours)`
        );

        return payrollRecord;
    }

    async generateEmployeeId() {
        const employees = await this.db.getAll('staff');
        const maxId = employees.reduce((max, emp) => {
            const idNum = parseInt(emp.employeeId?.replace('EMP', '') || '0');
            return Math.max(max, idNum);
        }, 0);
        
        return `EMP${(maxId + 1).toString().padStart(4, '0')}`;
    }

    async getEmployee(staffId) {
        if (!this.auth.canAccess('payroll') && this.auth.getCurrentUser().id !== staffId) {
            throw new Error('Insufficient permissions to view employee data');
        }

        return await this.db.get('staff', staffId);
    }

    async getAllEmployees() {
        if (!this.auth.canAccess('payroll')) {
            throw new Error('Insufficient permissions to view employees');
        }

        const employees = await this.db.getAll('staff');
        return employees.filter(emp => emp.status === 'active');
    }

    async searchEmployees(filters = {}) {
        if (!this.auth.canAccess('payroll')) {
            throw new Error('Insufficient permissions to view employees');
        }

        let employees = await this.getAllEmployees();

        if (filters.search) {
            const searchTerm = filters.search.toLowerCase();
            employees = employees.filter(emp => 
                emp.name.toLowerCase().includes(searchTerm) ||
                emp.employeeId.toLowerCase().includes(searchTerm) ||
                emp.role.toLowerCase().includes(searchTerm)
            );
        }

        if (filters.role) {
            employees = employees.filter(emp => emp.role === filters.role);
        }

        if (filters.status) {
            employees = employees.filter(emp => emp.status === filters.status);
        }

        if (filters.currentlyClocked !== undefined) {
            employees = employees.filter(emp => emp.currentlyClocked === filters.currentlyClocked);
        }

        return employees;
    }

    async getStaffStats() {
        if (!this.auth.canAccess('payroll')) {
            throw new Error('Insufficient permissions to view staff stats');
        }

        const employees = await this.db.getAll('staff');
        const activeEmployees = employees.filter(emp => emp.status === 'active');
        
        const stats = {
            totalEmployees: activeEmployees.length,
            currentlyClocked: activeEmployees.filter(emp => emp.currentlyClocked).length,
            totalHoursThisMonth: 0,
            averageHoursPerEmployee: 0,
            byRole: {},
            payrollTotal: 0,
            topPerformers: []
        };

        // Calculate stats
        activeEmployees.forEach(emp => {
            // Count by role
            stats.byRole[emp.role] = (stats.byRole[emp.role] || 0) + 1;
            
            // Sum total hours
            stats.totalHoursThisMonth += emp.totalHours || 0;
            
            // Sum payroll
            stats.payrollTotal += emp.totalPay || 0;
        });

        if (activeEmployees.length > 0) {
            stats.averageHoursPerEmployee = stats.totalHoursThisMonth / activeEmployees.length;
        }

        // Top performers by hours worked
        stats.topPerformers = activeEmployees
            .filter(emp => emp.totalHours > 0)
            .sort((a, b) => (b.totalHours || 0) - (a.totalHours || 0))
            .slice(0, 5)
            .map(emp => ({
                name: emp.name,
                employeeId: emp.employeeId,
                role: emp.role,
                totalHours: emp.totalHours,
                performanceRating: emp.performanceRating || 0
            }));

        return stats;
    }

    async getAttendanceReport(staffId, startDate, endDate) {
        const employee = await this.getEmployee(staffId);
        if (!employee) {
            throw new Error('Employee not found');
        }

        const start = new Date(startDate);
        const end = new Date(endDate);
        
        const attendanceRecords = (employee.attendanceLog || []).filter(entry => {
            const entryDate = new Date(entry.date);
            return entryDate >= start && entryDate <= end;
        });

        const report = {
            employee: {
                name: employee.name,
                employeeId: employee.employeeId,
                role: employee.role
            },
            period: { startDate, endDate },
            totalDays: attendanceRecords.length,
            totalHours: attendanceRecords.reduce((sum, entry) => sum + (entry.hoursWorked || 0), 0),
            averageHoursPerDay: 0,
            attendanceRecords: attendanceRecords.sort((a, b) => new Date(a.date) - new Date(b.date))
        };

        if (report.totalDays > 0) {
            report.averageHoursPerDay = report.totalHours / report.totalDays;
        }

        return report;
    }

    async getCurrentlyWorking() {
        const employees = await this.getAllEmployees();
        return employees.filter(emp => emp.currentlyClocked);
    }

    async getSchedule(date) {
        const employees = await this.getAllEmployees();
        const schedule = [];

        employees.forEach(emp => {
            const dayShifts = (emp.shifts || []).filter(shift => shift.date === date);
            dayShifts.forEach(shift => {
                schedule.push({
                    ...shift,
                    employeeName: emp.name,
                    employeeId: emp.employeeId,
                    employeeRole: emp.role
                });
            });
        });

        return schedule.sort((a, b) => a.startTime.localeCompare(b.startTime));
    }

    getRoles() {
        return this.roles;
    }

    getShiftTypes() {
        return this.shiftTypes;
    }

    getPayTypes() {
        return this.payTypes;
    }
}

// Export for use in other modules
window.StaffManager = StaffManager;
