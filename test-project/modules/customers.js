/**
 * Customer Management Module
 * Handles customer data, preferences, order history, and loyalty programs
 */

class CustomerManager {
    constructor(dbManager, authManager) {
        this.db = dbManager;
        this.auth = authManager;
        this.loyaltyPointsRate = 0.01; // 1 point per dollar spent
        this.loyaltyRedemptionRate = 0.01; // $0.01 per point
    }

    async addCustomer(customerData) {
        if (!this.auth.canAccess('customers', 'create')) {
            throw new Error('Insufficient permissions to add customers');
        }

        // Check if phone number already exists
        if (customerData.phone) {
            const existingCustomers = await this.db.query('customers', 'phone', customerData.phone);
            if (existingCustomers.length > 0) {
                throw new Error('Customer with this phone number already exists');
            }
        }

        const customer = {
            ...customerData,
            id: undefined,
            createdAt: new Date().toISOString(),
            createdBy: this.auth.getCurrentUser().id,
            loyaltyPoints: 0,
            totalSpent: 0,
            totalOrders: 0,
            lastVisit: null,
            preferences: customerData.preferences || [],
            notes: customerData.notes || '',
            status: 'active'
        };

        const customerId = await this.db.add('customers', customer);
        
        await this.auth.logAction(
            this.auth.getCurrentUser().id,
            'CUSTOMER_ADD',
            `Added customer: ${customer.name} (${customer.phone})`
        );

        return customerId;
    }

    async updateCustomer(customerId, updates) {
        if (!this.auth.canAccess('customers', 'update')) {
            throw new Error('Insufficient permissions to update customers');
        }

        const existingCustomer = await this.db.get('customers', customerId);
        if (!existingCustomer) {
            throw new Error('Customer not found');
        }

        // Check phone number uniqueness if being updated
        if (updates.phone && updates.phone !== existingCustomer.phone) {
            const existingCustomers = await this.db.query('customers', 'phone', updates.phone);
            if (existingCustomers.length > 0) {
                throw new Error('Customer with this phone number already exists');
            }
        }

        const updatedCustomer = {
            ...existingCustomer,
            ...updates,
            updatedAt: new Date().toISOString(),
            updatedBy: this.auth.getCurrentUser().id
        };

        await this.db.update('customers', updatedCustomer);
        
        await this.auth.logAction(
            this.auth.getCurrentUser().id,
            'CUSTOMER_UPDATE',
            `Updated customer: ${updatedCustomer.name}`
        );

        return updatedCustomer;
    }

    async deleteCustomer(customerId) {
        if (!this.auth.canAccess('customers', 'delete')) {
            throw new Error('Insufficient permissions to delete customers');
        }

        const customer = await this.db.get('customers', customerId);
        if (!customer) {
            throw new Error('Customer not found');
        }

        // Soft delete - mark as inactive instead of removing
        const updatedCustomer = {
            ...customer,
            status: 'inactive',
            deletedAt: new Date().toISOString(),
            deletedBy: this.auth.getCurrentUser().id
        };

        await this.db.update('customers', updatedCustomer);
        
        await this.auth.logAction(
            this.auth.getCurrentUser().id,
            'CUSTOMER_DELETE',
            `Deleted customer: ${customer.name}`
        );
    }

    async getCustomer(customerId) {
        if (!this.auth.canAccess('customers')) {
            throw new Error('Insufficient permissions to view customers');
        }

        const customer = await this.db.get('customers', customerId);
        if (customer) {
            return await this.enrichCustomerWithOrderHistory(customer);
        }
        return null;
    }

    async getAllCustomers() {
        if (!this.auth.canAccess('customers')) {
            throw new Error('Insufficient permissions to view customers');
        }

        const customers = await this.db.getAll('customers');
        return customers.filter(customer => customer.status === 'active');
    }

    async searchCustomers(filters = {}) {
        if (!this.auth.canAccess('customers')) {
            throw new Error('Insufficient permissions to view customers');
        }

        let customers = await this.getAllCustomers();

        // Apply filters
        if (filters.search) {
            const searchTerm = filters.search.toLowerCase();
            customers = customers.filter(customer => 
                customer.name.toLowerCase().includes(searchTerm) ||
                customer.phone?.includes(searchTerm) ||
                customer.email?.toLowerCase().includes(searchTerm)
            );
        }

        if (filters.loyaltyTier) {
            customers = customers.filter(customer => 
                this.getLoyaltyTier(customer.loyaltyPoints) === filters.loyaltyTier
            );
        }

        if (filters.minSpent !== undefined) {
            customers = customers.filter(customer => 
                (customer.totalSpent || 0) >= filters.minSpent
            );
        }

        if (filters.maxSpent !== undefined) {
            customers = customers.filter(customer => 
                (customer.totalSpent || 0) <= filters.maxSpent
            );
        }

        // Sort options
        if (filters.sortBy) {
            switch (filters.sortBy) {
                case 'name':
                    customers.sort((a, b) => a.name.localeCompare(b.name));
                    break;
                case 'totalSpent':
                    customers.sort((a, b) => (b.totalSpent || 0) - (a.totalSpent || 0));
                    break;
                case 'loyaltyPoints':
                    customers.sort((a, b) => (b.loyaltyPoints || 0) - (a.loyaltyPoints || 0));
                    break;
                case 'lastVisit':
                    customers.sort((a, b) => {
                        if (!a.lastVisit && !b.lastVisit) return 0;
                        if (!a.lastVisit) return 1;
                        if (!b.lastVisit) return -1;
                        return new Date(b.lastVisit) - new Date(a.lastVisit);
                    });
                    break;
                case 'totalOrders':
                    customers.sort((a, b) => (b.totalOrders || 0) - (a.totalOrders || 0));
                    break;
                default:
                    break;
            }
        }

        return customers;
    }

    async enrichCustomerWithOrderHistory(customer) {
        try {
            // Get customer's order history
            const orders = await this.db.query('orders', 'customerId', customer.id);
            const recentOrders = orders
                .sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp))
                .slice(0, 10);

            // Calculate favorite items
            const itemCounts = {};
            orders.forEach(order => {
                if (order.orderItems) {
                    order.orderItems.forEach(item => {
                        itemCounts[item.name] = (itemCounts[item.name] || 0) + item.quantity;
                    });
                }
            });

            const favoriteItems = Object.entries(itemCounts)
                .sort(([,a], [,b]) => b - a)
                .slice(0, 5)
                .map(([name, count]) => ({ name, count }));

            return {
                ...customer,
                recentOrders,
                favoriteItems,
                loyaltyTier: this.getLoyaltyTier(customer.loyaltyPoints || 0)
            };
        } catch (error) {
            console.warn('Could not enrich customer with order history:', error);
            return {
                ...customer,
                recentOrders: [],
                favoriteItems: [],
                loyaltyTier: this.getLoyaltyTier(customer.loyaltyPoints || 0)
            };
        }
    }

    async recordPurchase(customerId, orderTotal, orderItems = []) {
        const customer = await this.db.get('customers', customerId);
        if (!customer) {
            throw new Error('Customer not found');
        }

        // Calculate loyalty points earned
        const pointsEarned = Math.floor(orderTotal * this.loyaltyPointsRate * 100);

        const updatedCustomer = {
            ...customer,
            totalSpent: (customer.totalSpent || 0) + orderTotal,
            totalOrders: (customer.totalOrders || 0) + 1,
            loyaltyPoints: (customer.loyaltyPoints || 0) + pointsEarned,
            lastVisit: new Date().toISOString()
        };

        await this.db.update('customers', updatedCustomer);

        await this.auth.logAction(
            this.auth.getCurrentUser().id,
            'CUSTOMER_PURCHASE',
            `Customer ${customer.name} made purchase: $${orderTotal} (${pointsEarned} points earned)`
        );

        return { updatedCustomer, pointsEarned };
    }

    async redeemLoyaltyPoints(customerId, pointsToRedeem) {
        if (!this.auth.canAccess('customers', 'update')) {
            throw new Error('Insufficient permissions to redeem loyalty points');
        }

        const customer = await this.db.get('customers', customerId);
        if (!customer) {
            throw new Error('Customer not found');
        }

        if ((customer.loyaltyPoints || 0) < pointsToRedeem) {
            throw new Error('Insufficient loyalty points');
        }

        const discountAmount = pointsToRedeem * this.loyaltyRedemptionRate;

        const updatedCustomer = {
            ...customer,
            loyaltyPoints: customer.loyaltyPoints - pointsToRedeem
        };

        await this.db.update('customers', updatedCustomer);

        await this.auth.logAction(
            this.auth.getCurrentUser().id,
            'LOYALTY_REDEEM',
            `Customer ${customer.name} redeemed ${pointsToRedeem} points for $${discountAmount.toFixed(2)} discount`
        );

        return { updatedCustomer, discountAmount };
    }

    getLoyaltyTier(points) {
        if (points >= 10000) return 'Platinum';
        if (points >= 5000) return 'Gold';
        if (points >= 1000) return 'Silver';
        return 'Bronze';
    }

    getLoyaltyTierBenefits(tier) {
        const benefits = {
            'Bronze': { discount: 0, pointsMultiplier: 1 },
            'Silver': { discount: 0.05, pointsMultiplier: 1.2 },
            'Gold': { discount: 0.10, pointsMultiplier: 1.5 },
            'Platinum': { discount: 0.15, pointsMultiplier: 2.0 }
        };
        return benefits[tier] || benefits['Bronze'];
    }

    async getCustomerStats() {
        if (!this.auth.canAccess('customers')) {
            throw new Error('Insufficient permissions to view customer stats');
        }

        const customers = await this.getAllCustomers();
        
        const stats = {
            totalCustomers: customers.length,
            totalSpent: customers.reduce((sum, customer) => sum + (customer.totalSpent || 0), 0),
            totalLoyaltyPoints: customers.reduce((sum, customer) => sum + (customer.loyaltyPoints || 0), 0),
            averageSpent: 0,
            averageOrders: 0,
            loyaltyTiers: { Bronze: 0, Silver: 0, Gold: 0, Platinum: 0 },
            topCustomers: [],
            newCustomersThisMonth: 0,
            returningCustomers: 0
        };

        if (customers.length > 0) {
            stats.averageSpent = stats.totalSpent / customers.length;
            stats.averageOrders = customers.reduce((sum, customer) => sum + (customer.totalOrders || 0), 0) / customers.length;
        }

        // Count loyalty tiers
        customers.forEach(customer => {
            const tier = this.getLoyaltyTier(customer.loyaltyPoints || 0);
            stats.loyaltyTiers[tier]++;
        });

        // Top customers by spending
        stats.topCustomers = customers
            .filter(customer => customer.totalSpent > 0)
            .sort((a, b) => (b.totalSpent || 0) - (a.totalSpent || 0))
            .slice(0, 10);

        // New customers this month
        const thisMonth = new Date();
        thisMonth.setDate(1);
        thisMonth.setHours(0, 0, 0, 0);
        
        stats.newCustomersThisMonth = customers.filter(customer => 
            new Date(customer.createdAt) >= thisMonth
        ).length;

        // Returning customers (more than 1 order)
        stats.returningCustomers = customers.filter(customer => 
            (customer.totalOrders || 0) > 1
        ).length;

        return stats;
    }

    async getCustomerRecommendations(customerId) {
        const customer = await this.enrichCustomerWithOrderHistory(customerId);
        if (!customer) {
            throw new Error('Customer not found');
        }

        const recommendations = {
            basedOnHistory: [],
            loyaltyOffers: [],
            personalizedDiscounts: []
        };

        // Recommendations based on order history
        if (customer.favoriteItems && customer.favoriteItems.length > 0) {
            // This would integrate with menu to suggest similar items
            recommendations.basedOnHistory = customer.favoriteItems.slice(0, 3);
        }

        // Loyalty offers based on tier
        const tier = this.getLoyaltyTier(customer.loyaltyPoints || 0);
        const benefits = this.getLoyaltyTierBenefits(tier);
        
        if (benefits.discount > 0) {
            recommendations.loyaltyOffers.push({
                type: 'tier_discount',
                description: `${tier} member discount: ${(benefits.discount * 100).toFixed(0)}% off`,
                discount: benefits.discount
            });
        }

        // Points redemption suggestions
        if (customer.loyaltyPoints >= 100) {
            const maxRedemption = Math.floor(customer.loyaltyPoints / 100) * 100;
            const discountValue = maxRedemption * this.loyaltyRedemptionRate;
            
            recommendations.loyaltyOffers.push({
                type: 'points_redemption',
                description: `Redeem ${maxRedemption} points for $${discountValue.toFixed(2)} off`,
                points: maxRedemption,
                discount: discountValue
            });
        }

        return recommendations;
    }

    async findCustomerByPhone(phone) {
        if (!this.auth.canAccess('customers')) {
            throw new Error('Insufficient permissions to search customers');
        }

        const customers = await this.db.query('customers', 'phone', phone);
        return customers.find(customer => customer.status === 'active') || null;
    }

    async getFrequentCustomers(minOrders = 5) {
        const customers = await this.getAllCustomers();
        return customers
            .filter(customer => (customer.totalOrders || 0) >= minOrders)
            .sort((a, b) => (b.totalOrders || 0) - (a.totalOrders || 0));
    }

    async getCustomersWithBirthdays(daysAhead = 7) {
        const customers = await this.getAllCustomers();
        const today = new Date();
        
        return customers.filter(customer => {
            if (!customer.birthday) return false;
            
            const birthday = new Date(customer.birthday);
            const thisYearBirthday = new Date(today.getFullYear(), birthday.getMonth(), birthday.getDate());
            
            if (thisYearBirthday < today) {
                thisYearBirthday.setFullYear(today.getFullYear() + 1);
            }
            
            const daysUntilBirthday = Math.ceil((thisYearBirthday - today) / (1000 * 60 * 60 * 24));
            return daysUntilBirthday <= daysAhead && daysUntilBirthday >= 0;
        });
    }
}

// Export for use in other modules
window.CustomerManager = CustomerManager;
