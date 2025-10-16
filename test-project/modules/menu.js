/**
 * Menu Management Module
 * Handles menu items, categories, pricing, and ingredient linking
 */

class MenuManager {
    constructor(dbManager, authManager, inventoryManager) {
        this.db = dbManager;
        this.auth = authManager;
        this.inventory = inventoryManager;
        this.categories = ['Appetizer', 'Main Course', 'Dessert', 'Beverage', 'Side Dish', 'Salad', 'Soup', 'Special'];
        this.statuses = ['active', 'inactive', 'seasonal', 'out_of_stock'];
    }

    async addMenuItem(menuData) {
        if (!this.auth.canAccess('menu', 'create')) {
            throw new Error('Insufficient permissions to add menu items');
        }

        // Validate ingredients exist in inventory
        if (menuData.ingredients && menuData.ingredients.length > 0) {
            await this.validateIngredients(menuData.ingredients);
        }

        const menuItem = {
            ...menuData,
            id: undefined,
            createdAt: new Date().toISOString(),
            createdBy: this.auth.getCurrentUser().id,
            status: menuData.status || 'active',
            timesOrdered: 0,
            revenue: 0,
            lastOrdered: null
        };

        const menuId = await this.db.add('menu', menuItem);
        
        await this.auth.logAction(
            this.auth.getCurrentUser().id,
            'MENU_ADD',
            `Added menu item: ${menuItem.name} - $${menuItem.price}`
        );

        return menuId;
    }

    async updateMenuItem(menuId, updates) {
        if (!this.auth.canAccess('menu', 'update')) {
            throw new Error('Insufficient permissions to update menu items');
        }

        const existingItem = await this.db.get('menu', menuId);
        if (!existingItem) {
            throw new Error('Menu item not found');
        }

        // Validate ingredients if being updated
        if (updates.ingredients) {
            await this.validateIngredients(updates.ingredients);
        }

        const updatedItem = {
            ...existingItem,
            ...updates,
            updatedAt: new Date().toISOString(),
            updatedBy: this.auth.getCurrentUser().id
        };

        await this.db.update('menu', updatedItem);
        
        await this.auth.logAction(
            this.auth.getCurrentUser().id,
            'MENU_UPDATE',
            `Updated menu item: ${updatedItem.name}`
        );

        return updatedItem;
    }

    async deleteMenuItem(menuId) {
        if (!this.auth.canAccess('menu', 'delete')) {
            throw new Error('Insufficient permissions to delete menu items');
        }

        const menuItem = await this.db.get('menu', menuId);
        if (!menuItem) {
            throw new Error('Menu item not found');
        }

        await this.db.delete('menu', menuId);
        
        await this.auth.logAction(
            this.auth.getCurrentUser().id,
            'MENU_DELETE',
            `Deleted menu item: ${menuItem.name}`
        );
    }

    async getMenuItem(menuId) {
        if (!this.auth.canAccess('menu')) {
            throw new Error('Insufficient permissions to view menu');
        }

        const menuItem = await this.db.get('menu', menuId);
        if (menuItem) {
            return await this.enrichMenuItemWithAvailability(menuItem);
        }
        return null;
    }

    async getAllMenuItems() {
        if (!this.auth.canAccess('menu')) {
            throw new Error('Insufficient permissions to view menu');
        }

        const menuItems = await this.db.getAll('menu');
        const enrichedItems = [];
        
        for (const item of menuItems) {
            enrichedItems.push(await this.enrichMenuItemWithAvailability(item));
        }
        
        return enrichedItems;
    }

    async searchMenuItems(filters = {}) {
        if (!this.auth.canAccess('menu')) {
            throw new Error('Insufficient permissions to view menu');
        }

        let menuItems = await this.getAllMenuItems();

        // Apply filters
        if (filters.search) {
            const searchTerm = filters.search.toLowerCase();
            menuItems = menuItems.filter(item => 
                item.name.toLowerCase().includes(searchTerm) ||
                item.description?.toLowerCase().includes(searchTerm) ||
                item.category.toLowerCase().includes(searchTerm)
            );
        }

        if (filters.category) {
            menuItems = menuItems.filter(item => item.category === filters.category);
        }

        if (filters.status) {
            menuItems = menuItems.filter(item => item.status === filters.status);
        }

        if (filters.available !== undefined) {
            menuItems = menuItems.filter(item => item.available === filters.available);
        }

        if (filters.priceMin !== undefined) {
            menuItems = menuItems.filter(item => item.price >= filters.priceMin);
        }

        if (filters.priceMax !== undefined) {
            menuItems = menuItems.filter(item => item.price <= filters.priceMax);
        }

        // Sort options
        if (filters.sortBy) {
            switch (filters.sortBy) {
                case 'name':
                    menuItems.sort((a, b) => a.name.localeCompare(b.name));
                    break;
                case 'price':
                    menuItems.sort((a, b) => a.price - b.price);
                    break;
                case 'category':
                    menuItems.sort((a, b) => a.category.localeCompare(b.category));
                    break;
                case 'popularity':
                    menuItems.sort((a, b) => b.timesOrdered - a.timesOrdered);
                    break;
                case 'revenue':
                    menuItems.sort((a, b) => b.revenue - a.revenue);
                    break;
                default:
                    break;
            }
        }

        return menuItems;
    }

    async enrichMenuItemWithAvailability(menuItem) {
        let available = menuItem.status === 'active';
        let unavailableIngredients = [];

        if (menuItem.ingredients && menuItem.ingredients.length > 0) {
            for (const ingredient of menuItem.ingredients) {
                try {
                    const inventoryItems = await this.inventory.searchProducts({
                        search: ingredient.name
                    });
                    
                    const availableItem = inventoryItems.find(item => 
                        item.name.toLowerCase() === ingredient.name.toLowerCase() &&
                        item.quantity >= ingredient.quantity
                    );

                    if (!availableItem) {
                        available = false;
                        unavailableIngredients.push(ingredient.name);
                    }
                } catch (error) {
                    // If inventory check fails, assume unavailable
                    available = false;
                    unavailableIngredients.push(ingredient.name);
                }
            }
        }

        return {
            ...menuItem,
            available,
            unavailableIngredients
        };
    }

    async validateIngredients(ingredients) {
        const allInventoryItems = await this.inventory.getAllProducts();
        
        for (const ingredient of ingredients) {
            const inventoryItem = allInventoryItems.find(item => 
                item.name.toLowerCase() === ingredient.name.toLowerCase()
            );
            
            if (!inventoryItem) {
                throw new Error(`Ingredient "${ingredient.name}" not found in inventory`);
            }
        }
    }

    async recordSale(menuId, quantity = 1, orderId = null) {
        const menuItem = await this.db.get('menu', menuId);
        if (!menuItem) {
            throw new Error('Menu item not found');
        }

        // Update menu item statistics
        const updatedItem = {
            ...menuItem,
            timesOrdered: (menuItem.timesOrdered || 0) + quantity,
            revenue: (menuItem.revenue || 0) + (menuItem.price * quantity),
            lastOrdered: new Date().toISOString()
        };

        await this.db.update('menu', updatedItem);

        // Reduce inventory for ingredients
        if (menuItem.ingredients && menuItem.ingredients.length > 0) {
            for (const ingredient of menuItem.ingredients) {
                try {
                    const inventoryItems = await this.inventory.searchProducts({
                        search: ingredient.name
                    });
                    
                    const inventoryItem = inventoryItems.find(item => 
                        item.name.toLowerCase() === ingredient.name.toLowerCase()
                    );

                    if (inventoryItem) {
                        const totalNeeded = ingredient.quantity * quantity;
                        if (inventoryItem.quantity >= totalNeeded) {
                            await this.inventory.consumeProduct(
                                inventoryItem.id,
                                totalNeeded,
                                `Used for ${quantity}x ${menuItem.name}${orderId ? ` (Order #${orderId})` : ''}`
                            );
                        }
                    }
                } catch (error) {
                    console.warn(`Could not reduce inventory for ingredient ${ingredient.name}:`, error);
                }
            }
        }

        await this.auth.logAction(
            this.auth.getCurrentUser().id,
            'MENU_SALE',
            `Sold ${quantity}x ${menuItem.name} - $${menuItem.price * quantity}`
        );

        return updatedItem;
    }

    async getMenuStats() {
        if (!this.auth.canAccess('menu')) {
            throw new Error('Insufficient permissions to view menu stats');
        }

        const menuItems = await this.getAllMenuItems();
        
        const stats = {
            totalItems: menuItems.length,
            activeItems: menuItems.filter(item => item.status === 'active').length,
            availableItems: menuItems.filter(item => item.available).length,
            totalRevenue: menuItems.reduce((sum, item) => sum + (item.revenue || 0), 0),
            totalOrders: menuItems.reduce((sum, item) => sum + (item.timesOrdered || 0), 0),
            averagePrice: menuItems.length > 0 ? 
                menuItems.reduce((sum, item) => sum + item.price, 0) / menuItems.length : 0,
            byCategory: {},
            topSellers: [],
            bottomPerformers: []
        };

        // Group by category
        menuItems.forEach(item => {
            if (!stats.byCategory[item.category]) {
                stats.byCategory[item.category] = { 
                    count: 0, 
                    revenue: 0, 
                    orders: 0,
                    averagePrice: 0
                };
            }
            stats.byCategory[item.category].count++;
            stats.byCategory[item.category].revenue += item.revenue || 0;
            stats.byCategory[item.category].orders += item.timesOrdered || 0;
        });

        // Calculate average prices by category
        Object.keys(stats.byCategory).forEach(category => {
            const categoryItems = menuItems.filter(item => item.category === category);
            stats.byCategory[category].averagePrice = 
                categoryItems.reduce((sum, item) => sum + item.price, 0) / categoryItems.length;
        });

        // Top sellers (by times ordered)
        stats.topSellers = menuItems
            .filter(item => item.timesOrdered > 0)
            .sort((a, b) => b.timesOrdered - a.timesOrdered)
            .slice(0, 10);

        // Bottom performers (active items with low orders)
        stats.bottomPerformers = menuItems
            .filter(item => item.status === 'active')
            .sort((a, b) => (a.timesOrdered || 0) - (b.timesOrdered || 0))
            .slice(0, 5);

        return stats;
    }

    async toggleItemStatus(menuId, status) {
        if (!this.auth.canAccess('menu', 'update')) {
            throw new Error('Insufficient permissions to update menu items');
        }

        const menuItem = await this.db.get('menu', menuId);
        if (!menuItem) {
            throw new Error('Menu item not found');
        }

        const updatedItem = await this.updateMenuItem(menuId, { status });
        
        await this.auth.logAction(
            this.auth.getCurrentUser().id,
            'MENU_STATUS_CHANGE',
            `Changed status of ${menuItem.name} to ${status}`
        );

        return updatedItem;
    }

    async duplicateMenuItem(menuId, newName) {
        if (!this.auth.canAccess('menu', 'create')) {
            throw new Error('Insufficient permissions to create menu items');
        }

        const originalItem = await this.db.get('menu', menuId);
        if (!originalItem) {
            throw new Error('Menu item not found');
        }

        const duplicatedItem = {
            ...originalItem,
            id: undefined,
            name: newName || `${originalItem.name} (Copy)`,
            timesOrdered: 0,
            revenue: 0,
            lastOrdered: null,
            createdAt: new Date().toISOString(),
            createdBy: this.auth.getCurrentUser().id
        };

        const newMenuId = await this.db.add('menu', duplicatedItem);
        
        await this.auth.logAction(
            this.auth.getCurrentUser().id,
            'MENU_DUPLICATE',
            `Duplicated menu item: ${originalItem.name} as ${duplicatedItem.name}`
        );

        return newMenuId;
    }

    async getPopularItems(limit = 10) {
        const menuItems = await this.getAllMenuItems();
        return menuItems
            .filter(item => item.timesOrdered > 0)
            .sort((a, b) => b.timesOrdered - a.timesOrdered)
            .slice(0, limit);
    }

    async getRevenueByCategory() {
        const menuItems = await this.getAllMenuItems();
        const revenueByCategory = {};

        menuItems.forEach(item => {
            if (!revenueByCategory[item.category]) {
                revenueByCategory[item.category] = 0;
            }
            revenueByCategory[item.category] += item.revenue || 0;
        });

        return revenueByCategory;
    }

    getCategories() {
        return this.categories;
    }

    getStatuses() {
        return this.statuses;
    }
}

// Export for use in other modules
window.MenuManager = MenuManager;
