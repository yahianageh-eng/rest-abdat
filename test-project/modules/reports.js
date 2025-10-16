/**
 * Reporting and Analytics Module
 * Generates comprehensive reports and analytics across all system modules
 */

class ReportsManager {
    constructor(dbManager, authManager, inventoryManager, menuManager, customerManager, orderManager, staffManager) {
        this.db = dbManager;
        this.auth = authManager;
        this.inventory = inventoryManager;
        this.menu = menuManager;
        this.customers = customerManager;
        this.orders = orderManager;
        this.staff = staffManager;
    }

    async generateSalesReport(startDate, endDate, options = {}) {
        if (!this.auth.canAccess('reports')) {
            throw new Error('Insufficient permissions to generate reports');
        }

        const orders = await this.orders.searchOrders({
            dateFrom: startDate,
            dateTo: endDate
        });

        const completedOrders = orders.filter(order => order.status === 'completed');
        
        const report = {
            reportType: 'sales',
            period: { startDate, endDate },
            generatedAt: new Date().toISOString(),
            generatedBy: this.auth.getCurrentUser().name,
            summary: {
                totalOrders: completedOrders.length,
                totalRevenue: completedOrders.reduce((sum, order) => sum + order.total, 0),
                averageOrderValue: 0,
                totalTax: completedOrders.reduce((sum, order) => sum + order.tax, 0),
                totalDiscounts: completedOrders.reduce((sum, order) => sum + (order.discount || 0), 0)
            },
            breakdown: {
                byDay: {},
                byOrderType: {},
                byPaymentMethod: {},
                byHour: Array(24).fill(0),
                topItems: {},
                customerAnalysis: {}
            }
        };

        if (completedOrders.length > 0) {
            report.summary.averageOrderValue = report.summary.totalRevenue / completedOrders.length;
        }

        // Daily breakdown
        completedOrders.forEach(order => {
            const date = order.timestamp.split('T')[0];
            if (!report.breakdown.byDay[date]) {
                report.breakdown.byDay[date] = { orders: 0, revenue: 0 };
            }
            report.breakdown.byDay[date].orders++;
            report.breakdown.byDay[date].revenue += order.total;

            // Order type breakdown
            const orderType = order.orderType;
            if (!report.breakdown.byOrderType[orderType]) {
                report.breakdown.byOrderType[orderType] = { orders: 0, revenue: 0 };
            }
            report.breakdown.byOrderType[orderType].orders++;
            report.breakdown.byOrderType[orderType].revenue += order.total;

            // Payment method breakdown
            if (order.paymentMethod) {
                if (!report.breakdown.byPaymentMethod[order.paymentMethod]) {
                    report.breakdown.byPaymentMethod[order.paymentMethod] = { orders: 0, revenue: 0 };
                }
                report.breakdown.byPaymentMethod[order.paymentMethod].orders++;
                report.breakdown.byPaymentMethod[order.paymentMethod].revenue += order.total;
            }

            // Hourly breakdown
            const hour = new Date(order.timestamp).getHours();
            report.breakdown.byHour[hour] += order.total;

            // Top items
            if (order.orderItems) {
                order.orderItems.forEach(item => {
                    if (!report.breakdown.topItems[item.name]) {
                        report.breakdown.topItems[item.name] = { quantity: 0, revenue: 0 };
                    }
                    report.breakdown.topItems[item.name].quantity += item.quantity;
                    report.breakdown.topItems[item.name].revenue += item.total;
                });
            }
        });

        // Convert topItems to sorted array
        report.breakdown.topItems = Object.entries(report.breakdown.topItems)
            .map(([name, data]) => ({ name, ...data }))
            .sort((a, b) => b.revenue - a.revenue);

        await this.auth.logAction(
            this.auth.getCurrentUser().id,
            'REPORT_GENERATE',
            `Generated sales report for ${startDate} to ${endDate}`
        );

        return report;
    }

    async generateInventoryReport(options = {}) {
        if (!this.auth.canAccess('reports')) {
            throw new Error('Insufficient permissions to generate reports');
        }

        const products = await this.inventory.getAllProducts();
        const stats = await this.inventory.getInventoryStats();
        
        const report = {
            reportType: 'inventory',
            generatedAt: new Date().toISOString(),
            generatedBy: this.auth.getCurrentUser().name,
            summary: {
                totalItems: stats.totalItems,
                totalValue: stats.totalValue,
                lowStockItems: stats.lowStock,
                expiredItems: stats.expired,
                nearExpiryItems: stats.nearExpiry
            },
            breakdown: {
                byCategory: stats.byCategory,
                byLocation: stats.byLocation,
                byStatus: {
                    ok: products.filter(p => p.status === 'OK').length,
                    lowStock: products.filter(p => p.status === 'LOW_STOCK').length,
                    outOfStock: products.filter(p => p.status === 'OUT_OF_STOCK').length,
                    nearExpiry: products.filter(p => p.status === 'NEAR_EXPIRY').length,
                    expired: products.filter(p => p.status === 'EXPIRED').length
                }
            },
            alerts: {
                lowStock: await this.inventory.getLowStockAlerts(),
                expiring: await this.inventory.getExpiryAlerts(7),
                fefoRecommendations: await this.inventory.getFEFORecommendations(10)
            },
            products: products.map(product => ({
                id: product.id,
                name: product.name,
                category: product.category,
                location: product.location,
                quantity: product.quantity,
                unit: product.unit,
                status: product.status,
                expiryDate: product.expiryDate,
                totalValue: product.totalValue
            }))
        };

        await this.auth.logAction(
            this.auth.getCurrentUser().id,
            'REPORT_GENERATE',
            'Generated inventory report'
        );

        return report;
    }

    async generateCustomerReport(startDate, endDate, options = {}) {
        if (!this.auth.canAccess('reports')) {
            throw new Error('Insufficient permissions to generate reports');
        }

        const customers = await this.customers.getAllCustomers();
        const stats = await this.customers.getCustomerStats();
        
        const report = {
            reportType: 'customer',
            period: { startDate, endDate },
            generatedAt: new Date().toISOString(),
            generatedBy: this.auth.getCurrentUser().name,
            summary: {
                totalCustomers: stats.totalCustomers,
                newCustomers: stats.newCustomersThisMonth,
                returningCustomers: stats.returningCustomers,
                totalSpent: stats.totalSpent,
                averageSpent: stats.averageSpent,
                totalLoyaltyPoints: stats.totalLoyaltyPoints
            },
            breakdown: {
                byLoyaltyTier: stats.loyaltyTiers,
                topCustomers: stats.topCustomers.slice(0, 20),
                spendingDistribution: this.calculateSpendingDistribution(customers),
                frequencyAnalysis: this.calculateFrequencyAnalysis(customers)
            }
        };

        await this.auth.logAction(
            this.auth.getCurrentUser().id,
            'REPORT_GENERATE',
            `Generated customer report for ${startDate} to ${endDate}`
        );

        return report;
    }

    async generateStaffReport(startDate, endDate, options = {}) {
        if (!this.auth.canAccess('reports')) {
            throw new Error('Insufficient permissions to generate reports');
        }

        const employees = await this.staff.getAllEmployees();
        const stats = await this.staff.getStaffStats();
        
        const report = {
            reportType: 'staff',
            period: { startDate, endDate },
            generatedAt: new Date().toISOString(),
            generatedBy: this.auth.getCurrentUser().name,
            summary: {
                totalEmployees: stats.totalEmployees,
                currentlyWorking: stats.currentlyClocked,
                totalHours: stats.totalHoursThisMonth,
                averageHours: stats.averageHoursPerEmployee,
                totalPayroll: stats.payrollTotal
            },
            breakdown: {
                byRole: stats.byRole,
                topPerformers: stats.topPerformers,
                attendanceAnalysis: await this.calculateAttendanceAnalysis(employees, startDate, endDate),
                payrollBreakdown: await this.calculatePayrollBreakdown(employees, startDate, endDate)
            }
        };

        await this.auth.logAction(
            this.auth.getCurrentUser().id,
            'REPORT_GENERATE',
            `Generated staff report for ${startDate} to ${endDate}`
        );

        return report;
    }

    async generateMenuPerformanceReport(startDate, endDate, options = {}) {
        if (!this.auth.canAccess('reports')) {
            throw new Error('Insufficient permissions to generate reports');
        }

        const menuItems = await this.menu.getAllMenuItems();
        const stats = await this.menu.getMenuStats();
        
        const report = {
            reportType: 'menu_performance',
            period: { startDate, endDate },
            generatedAt: new Date().toISOString(),
            generatedBy: this.auth.getCurrentUser().name,
            summary: {
                totalItems: stats.totalItems,
                activeItems: stats.activeItems,
                availableItems: stats.availableItems,
                totalRevenue: stats.totalRevenue,
                totalOrders: stats.totalOrders,
                averagePrice: stats.averagePrice
            },
            breakdown: {
                byCategory: stats.byCategory,
                topSellers: stats.topSellers,
                bottomPerformers: stats.bottomPerformers,
                profitabilityAnalysis: await this.calculateMenuProfitability(menuItems),
                availabilityIssues: menuItems.filter(item => !item.available && item.status === 'active')
            }
        };

        await this.auth.logAction(
            this.auth.getCurrentUser().id,
            'REPORT_GENERATE',
            `Generated menu performance report for ${startDate} to ${endDate}`
        );

        return report;
    }

    async generateFinancialReport(startDate, endDate, options = {}) {
        if (!this.auth.canAccess('reports')) {
            throw new Error('Insufficient permissions to generate reports');
        }

        const salesReport = await this.generateSalesReport(startDate, endDate);
        const staffReport = await this.generateStaffReport(startDate, endDate);
        const inventoryReport = await this.generateInventoryReport();
        
        const report = {
            reportType: 'financial',
            period: { startDate, endDate },
            generatedAt: new Date().toISOString(),
            generatedBy: this.auth.getCurrentUser().name,
            revenue: {
                totalRevenue: salesReport.summary.totalRevenue,
                totalTax: salesReport.summary.totalTax,
                totalDiscounts: salesReport.summary.totalDiscounts,
                netRevenue: salesReport.summary.totalRevenue - salesReport.summary.totalDiscounts
            },
            expenses: {
                payroll: staffReport.summary.totalPayroll,
                inventory: inventoryReport.summary.totalValue,
                // Add other expense categories as needed
                total: staffReport.summary.totalPayroll
            },
            profitability: {
                grossProfit: 0,
                netProfit: 0,
                profitMargin: 0
            },
            cashFlow: {
                cashIn: salesReport.summary.totalRevenue,
                cashOut: staffReport.summary.totalPayroll,
                netCashFlow: 0
            }
        };

        // Calculate profitability
        report.profitability.grossProfit = report.revenue.netRevenue - report.expenses.inventory;
        report.profitability.netProfit = report.profitability.grossProfit - report.expenses.payroll;
        
        if (report.revenue.netRevenue > 0) {
            report.profitability.profitMargin = (report.profitability.netProfit / report.revenue.netRevenue) * 100;
        }

        // Calculate cash flow
        report.cashFlow.netCashFlow = report.cashFlow.cashIn - report.cashFlow.cashOut;

        await this.auth.logAction(
            this.auth.getCurrentUser().id,
            'REPORT_GENERATE',
            `Generated financial report for ${startDate} to ${endDate}`
        );

        return report;
    }

    calculateSpendingDistribution(customers) {
        const ranges = [
            { min: 0, max: 50, label: '$0-$50', count: 0 },
            { min: 50, max: 100, label: '$50-$100', count: 0 },
            { min: 100, max: 250, label: '$100-$250', count: 0 },
            { min: 250, max: 500, label: '$250-$500', count: 0 },
            { min: 500, max: Infinity, label: '$500+', count: 0 }
        ];

        customers.forEach(customer => {
            const spent = customer.totalSpent || 0;
            const range = ranges.find(r => spent >= r.min && spent < r.max);
            if (range) range.count++;
        });

        return ranges;
    }

    calculateFrequencyAnalysis(customers) {
        const frequencies = [
            { min: 0, max: 1, label: 'One-time', count: 0 },
            { min: 1, max: 5, label: '2-5 visits', count: 0 },
            { min: 5, max: 10, label: '6-10 visits', count: 0 },
            { min: 10, max: 20, label: '11-20 visits', count: 0 },
            { min: 20, max: Infinity, label: '20+ visits', count: 0 }
        ];

        customers.forEach(customer => {
            const orders = customer.totalOrders || 0;
            const frequency = frequencies.find(f => orders >= f.min && orders < f.max);
            if (frequency) frequency.count++;
        });

        return frequencies;
    }

    async calculateAttendanceAnalysis(employees, startDate, endDate) {
        const analysis = {
            totalHours: 0,
            averageHoursPerEmployee: 0,
            attendanceRate: 0,
            punctualityRate: 0
        };

        let totalEmployees = 0;
        let totalScheduledDays = 0;
        let totalWorkedDays = 0;

        for (const employee of employees) {
            if (employee.attendanceLog) {
                const periodAttendance = employee.attendanceLog.filter(entry => {
                    const entryDate = new Date(entry.date);
                    return entryDate >= new Date(startDate) && entryDate <= new Date(endDate);
                });

                analysis.totalHours += periodAttendance.reduce((sum, entry) => sum + (entry.hoursWorked || 0), 0);
                totalWorkedDays += periodAttendance.length;
                totalEmployees++;
            }
        }

        if (totalEmployees > 0) {
            analysis.averageHoursPerEmployee = analysis.totalHours / totalEmployees;
        }

        return analysis;
    }

    async calculatePayrollBreakdown(employees, startDate, endDate) {
        const breakdown = {
            totalRegularHours: 0,
            totalOvertimeHours: 0,
            totalRegularPay: 0,
            totalOvertimePay: 0,
            totalBonuses: 0,
            totalDeductions: 0,
            netPayroll: 0
        };

        // This would integrate with actual payroll calculations
        // For now, return estimated breakdown
        employees.forEach(employee => {
            const estimatedHours = employee.totalHours || 0;
            const hourlyRate = employee.hourlyRate || 15;
            
            breakdown.totalRegularHours += Math.min(estimatedHours, 160); // 40 hours/week * 4 weeks
            breakdown.totalOvertimeHours += Math.max(0, estimatedHours - 160);
            breakdown.totalRegularPay += Math.min(estimatedHours, 160) * hourlyRate;
            breakdown.totalOvertimePay += Math.max(0, estimatedHours - 160) * hourlyRate * 1.5;
            breakdown.totalBonuses += employee.bonus || 0;
        });

        breakdown.totalDeductions = (breakdown.totalRegularPay + breakdown.totalOvertimePay) * 0.22; // 22% tax
        breakdown.netPayroll = breakdown.totalRegularPay + breakdown.totalOvertimePay + breakdown.totalBonuses - breakdown.totalDeductions;

        return breakdown;
    }

    async calculateMenuProfitability(menuItems) {
        const profitability = [];

        for (const item of menuItems) {
            let costOfGoods = 0;
            
            if (item.ingredients && item.ingredients.length > 0) {
                for (const ingredient of item.ingredients) {
                    try {
                        const inventoryItems = await this.inventory.searchProducts({
                            search: ingredient.name
                        });
                        
                        const inventoryItem = inventoryItems.find(inv => 
                            inv.name.toLowerCase() === ingredient.name.toLowerCase()
                        );
                        
                        if (inventoryItem && inventoryItem.costPerUnit) {
                            costOfGoods += ingredient.quantity * inventoryItem.costPerUnit;
                        }
                    } catch (error) {
                        console.warn(`Could not calculate cost for ingredient ${ingredient.name}`);
                    }
                }
            }

            const profit = item.price - costOfGoods;
            const profitMargin = item.price > 0 ? (profit / item.price) * 100 : 0;

            profitability.push({
                name: item.name,
                price: item.price,
                costOfGoods: parseFloat(costOfGoods.toFixed(2)),
                profit: parseFloat(profit.toFixed(2)),
                profitMargin: parseFloat(profitMargin.toFixed(2)),
                timesOrdered: item.timesOrdered || 0,
                totalProfit: parseFloat((profit * (item.timesOrdered || 0)).toFixed(2))
            });
        }

        return profitability.sort((a, b) => b.totalProfit - a.totalProfit);
    }

    async exportReportToCSV(report) {
        let csvContent = '';
        
        // Add report header
        csvContent += `Report Type: ${report.reportType}\n`;
        csvContent += `Generated At: ${report.generatedAt}\n`;
        csvContent += `Generated By: ${report.generatedBy}\n`;
        
        if (report.period) {
            csvContent += `Period: ${report.period.startDate} to ${report.period.endDate}\n`;
        }
        
        csvContent += '\n';

        // Add summary section
        if (report.summary) {
            csvContent += 'SUMMARY\n';
            Object.entries(report.summary).forEach(([key, value]) => {
                csvContent += `${key},${value}\n`;
            });
            csvContent += '\n';
        }

        // Add breakdown sections based on report type
        if (report.breakdown) {
            Object.entries(report.breakdown).forEach(([section, data]) => {
                csvContent += `${section.toUpperCase()}\n`;
                
                if (Array.isArray(data)) {
                    if (data.length > 0 && typeof data[0] === 'object') {
                        // Array of objects - create table
                        const headers = Object.keys(data[0]);
                        csvContent += headers.join(',') + '\n';
                        data.forEach(item => {
                            csvContent += headers.map(h => item[h] || '').join(',') + '\n';
                        });
                    } else {
                        // Simple array
                        data.forEach((item, index) => {
                            csvContent += `${index},${item}\n`;
                        });
                    }
                } else if (typeof data === 'object') {
                    // Object - key-value pairs
                    Object.entries(data).forEach(([key, value]) => {
                        if (typeof value === 'object') {
                            csvContent += `${key},${JSON.stringify(value)}\n`;
                        } else {
                            csvContent += `${key},${value}\n`;
                        }
                    });
                }
                csvContent += '\n';
            });
        }

        // Create and download file
        const blob = new Blob([csvContent], { type: 'text/csv' });
        const url = window.URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `${report.reportType}_report_${new Date().toISOString().slice(0, 10)}.csv`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        window.URL.revokeObjectURL(url);

        await this.auth.logAction(
            this.auth.getCurrentUser().id,
            'REPORT_EXPORT',
            `Exported ${report.reportType} report to CSV`
        );
    }

    async generatePrintableReport(report) {
        const printContent = this.generateReportHTML(report);
        
        const printWindow = window.open('', '_blank');
        printWindow.document.write(printContent);
        printWindow.document.close();
        printWindow.print();

        await this.auth.logAction(
            this.auth.getCurrentUser().id,
            'REPORT_PRINT',
            `Printed ${report.reportType} report`
        );
    }

    generateReportHTML(report) {
        return `
            <!DOCTYPE html>
            <html>
            <head>
                <title>${report.reportType.toUpperCase()} Report</title>
                <style>
                    body { font-family: Arial, sans-serif; margin: 20px; }
                    .header { text-align: center; margin-bottom: 30px; }
                    .summary { background: #f5f5f5; padding: 15px; margin-bottom: 20px; }
                    .section { margin-bottom: 25px; }
                    table { width: 100%; border-collapse: collapse; margin-bottom: 15px; }
                    th, td { border: 1px solid #ddd; padding: 8px; text-align: left; }
                    th { background-color: #f2f2f2; }
                    .footer { text-align: center; margin-top: 30px; font-size: 12px; color: #666; }
                </style>
            </head>
            <body>
                <div class="header">
                    <h1>Restaurant Management System</h1>
                    <h2>${report.reportType.replace('_', ' ').toUpperCase()} Report</h2>
                    <p>Generated on: ${new Date(report.generatedAt).toLocaleString()}</p>
                    <p>Generated by: ${report.generatedBy}</p>
                    ${report.period ? `<p>Period: ${report.period.startDate} to ${report.period.endDate}</p>` : ''}
                </div>
                
                ${this.generateReportSections(report)}
                
                <div class="footer">
                    <p>This report was generated automatically by the Restaurant Management System</p>
                </div>
            </body>
            </html>
        `;
    }

    generateReportSections(report) {
        let html = '';
        
        // Summary section
        if (report.summary) {
            html += '<div class="section summary"><h3>Summary</h3>';
            Object.entries(report.summary).forEach(([key, value]) => {
                const displayKey = key.replace(/([A-Z])/g, ' $1').replace(/^./, str => str.toUpperCase());
                const displayValue = typeof value === 'number' && key.includes('revenue') || key.includes('total') || key.includes('average') 
                    ? `$${value.toFixed(2)}` : value;
                html += `<p><strong>${displayKey}:</strong> ${displayValue}</p>`;
            });
            html += '</div>';
        }

        // Breakdown sections
        if (report.breakdown) {
            Object.entries(report.breakdown).forEach(([section, data]) => {
                html += `<div class="section"><h3>${section.replace(/([A-Z])/g, ' $1').replace(/^./, str => str.toUpperCase())}</h3>`;
                
                if (Array.isArray(data) && data.length > 0) {
                    if (typeof data[0] === 'object') {
                        // Table format
                        html += '<table><thead><tr>';
                        Object.keys(data[0]).forEach(key => {
                            html += `<th>${key.replace(/([A-Z])/g, ' $1').replace(/^./, str => str.toUpperCase())}</th>`;
                        });
                        html += '</tr></thead><tbody>';
                        
                        data.forEach(item => {
                            html += '<tr>';
                            Object.values(item).forEach(value => {
                                html += `<td>${value}</td>`;
                            });
                            html += '</tr>';
                        });
                        html += '</tbody></table>';
                    }
                } else if (typeof data === 'object') {
                    // Key-value pairs
                    html += '<table><tbody>';
                    Object.entries(data).forEach(([key, value]) => {
                        html += `<tr><td><strong>${key}</strong></td><td>${typeof value === 'object' ? JSON.stringify(value) : value}</td></tr>`;
                    });
                    html += '</tbody></table>';
                }
                
                html += '</div>';
            });
        }

        return html;
    }
}

// Export for use in other modules
window.ReportsManager = ReportsManager;
