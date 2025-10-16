/**
 * Order Management Module
 * Handles order creation, processing, status updates, and payment integration
 */

class OrderManager {
    constructor(dbManager, authManager, menuManager, customerManager, inventoryManager) {
        this.db = dbManager;
        this.auth = authManager;
        this.menu = menuManager;
        this.customers = customerManager;
        this.inventory = inventoryManager;
        
        this.orderTypes = ['dine_in', 'takeaway', 'delivery'];
        this.orderStatuses = ['pending', 'confirmed', 'preparing', 'ready', 'served', 'completed', 'cancelled'];
        this.paymentMethods = ['cash', 'credit_card', 'debit_card', 'mobile_payment', 'loyalty_points'];
        this.paymentStatuses = ['pending', 'paid', 'refunded', 'failed'];
        
        this.taxRate = 0.08; // 8% tax rate
        this.deliveryFee = 5.00;
    }

    async createOrder(orderData) {
        if (!this.auth.canAccess('orders', 'create')) {
            throw new Error('Insufficient permissions to create orders');
        }

        // Validate order items and calculate totals
        const { validatedItems, subtotal } = await this.validateAndCalculateOrder(orderData.orderItems);
        
        // Calculate tax and total
        const tax = subtotal * this.taxRate;
        const deliveryFee = orderData.orderType === 'delivery' ? this.deliveryFee : 0;
        const discount = orderData.discount || 0;
        const total = subtotal + tax + deliveryFee - discount;

        const order = {
            ...orderData,
            id: undefined,
            orderItems: validatedItems,
            subtotal: parseFloat(subtotal.toFixed(2)),
            tax: parseFloat(tax.toFixed(2)),
            deliveryFee: parseFloat(deliveryFee.toFixed(2)),
            discount: parseFloat(discount.toFixed(2)),
            total: parseFloat(total.toFixed(2)),
            status: 'pending',
            paymentStatus: 'pending',
            timestamp: new Date().toISOString(),
            createdBy: this.auth.getCurrentUser().id,
            estimatedTime: this.calculateEstimatedTime(validatedItems),
            orderNumber: await this.generateOrderNumber()
        };

        const orderId = await this.db.add('orders', order);
        
        await this.auth.logAction(
            this.auth.getCurrentUser().id,
            'ORDER_CREATE',
            `Created order #${order.orderNumber} - $${order.total} (${order.orderType})`
        );

        return { ...order, id: orderId };
    }

    async updateOrder(orderId, updates) {
        if (!this.auth.canAccess('orders', 'update')) {
            throw new Error('Insufficient permissions to update orders');
        }

        const existingOrder = await this.db.get('orders', orderId);
        if (!existingOrder) {
            throw new Error('Order not found');
        }

        // If order items are being updated, recalculate totals
        if (updates.orderItems) {
            const { validatedItems, subtotal } = await this.validateAndCalculateOrder(updates.orderItems);
            const tax = subtotal * this.taxRate;
            const deliveryFee = (updates.orderType || existingOrder.orderType) === 'delivery' ? this.deliveryFee : 0;
            const discount = updates.discount || existingOrder.discount || 0;
            const total = subtotal + tax + deliveryFee - discount;

            updates.orderItems = validatedItems;
            updates.subtotal = parseFloat(subtotal.toFixed(2));
            updates.tax = parseFloat(tax.toFixed(2));
            updates.deliveryFee = parseFloat(deliveryFee.toFixed(2));
            updates.total = parseFloat(total.toFixed(2));
        }

        const updatedOrder = {
            ...existingOrder,
            ...updates,
            updatedAt: new Date().toISOString(),
            updatedBy: this.auth.getCurrentUser().id
        };

        await this.db.update('orders', updatedOrder);
        
        await this.auth.logAction(
            this.auth.getCurrentUser().id,
            'ORDER_UPDATE',
            `Updated order #${existingOrder.orderNumber}`
        );

        return updatedOrder;
    }

    async updateOrderStatus(orderId, newStatus) {
        const order = await this.db.get('orders', orderId);
        if (!order) {
            throw new Error('Order not found');
        }

        const statusHistory = order.statusHistory || [];
        statusHistory.push({
            status: newStatus,
            timestamp: new Date().toISOString(),
            updatedBy: this.auth.getCurrentUser().id
        });

        const updatedOrder = {
            ...order,
            status: newStatus,
            statusHistory,
            updatedAt: new Date().toISOString()
        };

        // If order is completed, process inventory consumption and customer loyalty
        if (newStatus === 'completed' && order.status !== 'completed') {
            await this.processOrderCompletion(updatedOrder);
        }

        await this.db.update('orders', updatedOrder);
        
        await this.auth.logAction(
            this.auth.getCurrentUser().id,
            'ORDER_STATUS_UPDATE',
            `Order #${order.orderNumber} status changed to ${newStatus}`
        );

        return updatedOrder;
    }

    async cancelOrder(orderId, reason = '') {
        if (!this.auth.canAccess('orders', 'cancel')) {
            throw new Error('Insufficient permissions to cancel orders');
        }

        const order = await this.db.get('orders', orderId);
        if (!order) {
            throw new Error('Order not found');
        }

        if (['completed', 'served'].includes(order.status)) {
            throw new Error('Cannot cancel completed or served orders');
        }

        const updatedOrder = await this.updateOrderStatus(orderId, 'cancelled');
        updatedOrder.cancellationReason = reason;
        updatedOrder.cancelledAt = new Date().toISOString();
        updatedOrder.cancelledBy = this.auth.getCurrentUser().id;

        await this.db.update('orders', updatedOrder);

        await this.auth.logAction(
            this.auth.getCurrentUser().id,
            'ORDER_CANCEL',
            `Cancelled order #${order.orderNumber}. Reason: ${reason}`
        );

        return updatedOrder;
    }

    async processPayment(orderId, paymentData) {
        if (!this.auth.canAccess('orders', 'payment')) {
            throw new Error('Insufficient permissions to process payments');
        }

        const order = await this.db.get('orders', orderId);
        if (!order) {
            throw new Error('Order not found');
        }

        // Create transaction record
        const transaction = {
            orderId: orderId,
            customerId: order.customerId,
            amount: paymentData.amount || order.total,
            paymentMethod: paymentData.paymentMethod,
            status: 'paid',
            timestamp: new Date().toISOString(),
            processedBy: this.auth.getCurrentUser().id,
            transactionId: this.generateTransactionId(),
            details: paymentData.details || {}
        };

        const transactionId = await this.db.add('transactions', transaction);

        // Update order payment status
        const updatedOrder = {
            ...order,
            paymentStatus: 'paid',
            paymentMethod: paymentData.paymentMethod,
            paidAt: new Date().toISOString(),
            transactionId: transactionId
        };

        await this.db.update('orders', updatedOrder);

        await this.auth.logAction(
            this.auth.getCurrentUser().id,
            'PAYMENT_PROCESS',
            `Processed payment for order #${order.orderNumber} - $${transaction.amount} via ${paymentData.paymentMethod}`
        );

        return { updatedOrder, transaction };
    }

    async validateAndCalculateOrder(orderItems) {
        if (!orderItems || orderItems.length === 0) {
            throw new Error('Order must contain at least one item');
        }

        const validatedItems = [];
        let subtotal = 0;

        for (const item of orderItems) {
            const menuItem = await this.menu.getMenuItem(item.menuId);
            if (!menuItem) {
                throw new Error(`Menu item with ID ${item.menuId} not found`);
            }

            if (!menuItem.available) {
                throw new Error(`${menuItem.name} is currently unavailable`);
            }

            const itemTotal = menuItem.price * item.quantity;
            subtotal += itemTotal;

            validatedItems.push({
                menuId: item.menuId,
                name: menuItem.name,
                price: menuItem.price,
                quantity: item.quantity,
                total: parseFloat(itemTotal.toFixed(2)),
                specialInstructions: item.specialInstructions || ''
            });
        }

        return { validatedItems, subtotal };
    }

    async processOrderCompletion(order) {
        // Record menu item sales
        for (const item of order.orderItems) {
            await this.menu.recordSale(item.menuId, item.quantity, order.id);
        }

        // Update customer loyalty points if customer exists
        if (order.customerId) {
            try {
                await this.customers.recordPurchase(
                    order.customerId,
                    order.total,
                    order.orderItems
                );
            } catch (error) {
                console.warn('Could not update customer loyalty:', error);
            }
        }
    }

    calculateEstimatedTime(orderItems) {
        // Base time + time per item (simplified calculation)
        const baseTime = 15; // 15 minutes base
        const timePerItem = 5; // 5 minutes per item
        const totalItems = orderItems.reduce((sum, item) => sum + item.quantity, 0);
        
        return baseTime + (totalItems * timePerItem);
    }

    async generateOrderNumber() {
        const today = new Date();
        const dateStr = today.toISOString().slice(0, 10).replace(/-/g, '');
        
        // Get today's orders to generate sequential number
        const todayOrders = await this.getOrdersByDate(today);
        const orderCount = todayOrders.length + 1;
        
        return `${dateStr}-${orderCount.toString().padStart(3, '0')}`;
    }

    generateTransactionId() {
        return 'TXN-' + Date.now() + '-' + Math.random().toString(36).substr(2, 9);
    }

    async getOrder(orderId) {
        if (!this.auth.canAccess('orders')) {
            throw new Error('Insufficient permissions to view orders');
        }

        return await this.db.get('orders', orderId);
    }

    async getAllOrders() {
        if (!this.auth.canAccess('orders')) {
            throw new Error('Insufficient permissions to view orders');
        }

        return await this.db.getAll('orders');
    }

    async searchOrders(filters = {}) {
        if (!this.auth.canAccess('orders')) {
            throw new Error('Insufficient permissions to view orders');
        }

        let orders = await this.getAllOrders();

        // Apply filters
        if (filters.status) {
            orders = orders.filter(order => order.status === filters.status);
        }

        if (filters.orderType) {
            orders = orders.filter(order => order.orderType === filters.orderType);
        }

        if (filters.paymentStatus) {
            orders = orders.filter(order => order.paymentStatus === filters.paymentStatus);
        }

        if (filters.customerId) {
            orders = orders.filter(order => order.customerId === filters.customerId);
        }

        if (filters.dateFrom) {
            const fromDate = new Date(filters.dateFrom);
            orders = orders.filter(order => new Date(order.timestamp) >= fromDate);
        }

        if (filters.dateTo) {
            const toDate = new Date(filters.dateTo);
            toDate.setHours(23, 59, 59, 999);
            orders = orders.filter(order => new Date(order.timestamp) <= toDate);
        }

        if (filters.minTotal !== undefined) {
            orders = orders.filter(order => order.total >= filters.minTotal);
        }

        if (filters.maxTotal !== undefined) {
            orders = orders.filter(order => order.total <= filters.maxTotal);
        }

        // Sort by timestamp (newest first)
        orders.sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp));

        return orders;
    }

    async getOrdersByDate(date) {
        const startOfDay = new Date(date);
        startOfDay.setHours(0, 0, 0, 0);
        
        const endOfDay = new Date(date);
        endOfDay.setHours(23, 59, 59, 999);

        return await this.searchOrders({
            dateFrom: startOfDay.toISOString(),
            dateTo: endOfDay.toISOString()
        });
    }

    async getActiveOrders() {
        return await this.searchOrders({
            status: ['pending', 'confirmed', 'preparing', 'ready'].join(',')
        });
    }

    async getOrderStats(dateFrom, dateTo) {
        if (!this.auth.canAccess('orders')) {
            throw new Error('Insufficient permissions to view order stats');
        }

        const orders = await this.searchOrders({ dateFrom, dateTo });
        
        const stats = {
            totalOrders: orders.length,
            totalRevenue: orders.reduce((sum, order) => sum + order.total, 0),
            averageOrderValue: 0,
            ordersByStatus: {},
            ordersByType: {},
            paymentMethods: {},
            topItems: {},
            hourlyDistribution: Array(24).fill(0),
            completedOrders: 0,
            cancelledOrders: 0
        };

        if (orders.length > 0) {
            stats.averageOrderValue = stats.totalRevenue / orders.length;
        }

        // Analyze orders
        orders.forEach(order => {
            // Count by status
            stats.ordersByStatus[order.status] = (stats.ordersByStatus[order.status] || 0) + 1;
            
            // Count by type
            stats.ordersByType[order.orderType] = (stats.ordersByType[order.orderType] || 0) + 1;
            
            // Count payment methods
            if (order.paymentMethod) {
                stats.paymentMethods[order.paymentMethod] = (stats.paymentMethods[order.paymentMethod] || 0) + 1;
            }
            
            // Count completed and cancelled
            if (order.status === 'completed') stats.completedOrders++;
            if (order.status === 'cancelled') stats.cancelledOrders++;
            
            // Hourly distribution
            const hour = new Date(order.timestamp).getHours();
            stats.hourlyDistribution[hour]++;
            
            // Top items
            if (order.orderItems) {
                order.orderItems.forEach(item => {
                    if (!stats.topItems[item.name]) {
                        stats.topItems[item.name] = { quantity: 0, revenue: 0 };
                    }
                    stats.topItems[item.name].quantity += item.quantity;
                    stats.topItems[item.name].revenue += item.total;
                });
            }
        });

        // Convert topItems to sorted array
        stats.topItems = Object.entries(stats.topItems)
            .map(([name, data]) => ({ name, ...data }))
            .sort((a, b) => b.quantity - a.quantity)
            .slice(0, 10);

        return stats;
    }

    async printReceipt(orderId) {
        const order = await this.getOrder(orderId);
        if (!order) {
            throw new Error('Order not found');
        }

        // Generate receipt HTML for printing
        const receipt = this.generateReceiptHTML(order);
        
        // Open print dialog
        const printWindow = window.open('', '_blank');
        printWindow.document.write(receipt);
        printWindow.document.close();
        printWindow.print();
        
        await this.auth.logAction(
            this.auth.getCurrentUser().id,
            'RECEIPT_PRINT',
            `Printed receipt for order #${order.orderNumber}`
        );
    }

    generateReceiptHTML(order) {
        const customer = order.customerName || 'Walk-in Customer';
        const orderDate = new Date(order.timestamp).toLocaleString();
        
        let itemsHTML = '';
        order.orderItems.forEach(item => {
            itemsHTML += `
                <tr>
                    <td>${item.name}</td>
                    <td>${item.quantity}</td>
                    <td>$${item.price.toFixed(2)}</td>
                    <td>$${item.total.toFixed(2)}</td>
                </tr>
            `;
        });

        return `
            <!DOCTYPE html>
            <html>
            <head>
                <title>Receipt - Order #${order.orderNumber}</title>
                <style>
                    body { font-family: monospace; max-width: 300px; margin: 0 auto; }
                    .header { text-align: center; margin-bottom: 20px; }
                    .order-info { margin-bottom: 15px; }
                    table { width: 100%; border-collapse: collapse; }
                    th, td { text-align: left; padding: 5px 0; }
                    .total-row { border-top: 1px solid #000; font-weight: bold; }
                    .footer { text-align: center; margin-top: 20px; font-size: 12px; }
                </style>
            </head>
            <body>
                <div class="header">
                    <h2>Restaurant Name</h2>
                    <p>123 Main Street<br>City, State 12345<br>Phone: (555) 123-4567</p>
                </div>
                
                <div class="order-info">
                    <p><strong>Order #:</strong> ${order.orderNumber}</p>
                    <p><strong>Date:</strong> ${orderDate}</p>
                    <p><strong>Customer:</strong> ${customer}</p>
                    <p><strong>Type:</strong> ${order.orderType.replace('_', ' ').toUpperCase()}</p>
                    ${order.tableNumber ? `<p><strong>Table:</strong> ${order.tableNumber}</p>` : ''}
                </div>
                
                <table>
                    <thead>
                        <tr>
                            <th>Item</th>
                            <th>Qty</th>
                            <th>Price</th>
                            <th>Total</th>
                        </tr>
                    </thead>
                    <tbody>
                        ${itemsHTML}
                    </tbody>
                </table>
                
                <table style="margin-top: 15px;">
                    <tr><td>Subtotal:</td><td style="text-align: right;">$${order.subtotal.toFixed(2)}</td></tr>
                    <tr><td>Tax:</td><td style="text-align: right;">$${order.tax.toFixed(2)}</td></tr>
                    ${order.deliveryFee > 0 ? `<tr><td>Delivery Fee:</td><td style="text-align: right;">$${order.deliveryFee.toFixed(2)}</td></tr>` : ''}
                    ${order.discount > 0 ? `<tr><td>Discount:</td><td style="text-align: right;">-$${order.discount.toFixed(2)}</td></tr>` : ''}
                    <tr class="total-row"><td>Total:</td><td style="text-align: right;">$${order.total.toFixed(2)}</td></tr>
                </table>
                
                <div class="footer">
                    <p>Thank you for your business!</p>
                    <p>Visit us again soon!</p>
                </div>
            </body>
            </html>
        `;
    }

    getOrderTypes() {
        return this.orderTypes;
    }

    getOrderStatuses() {
        return this.orderStatuses;
    }

    getPaymentMethods() {
        return this.paymentMethods;
    }
}

// Export for use in other modules
window.OrderManager = OrderManager;
