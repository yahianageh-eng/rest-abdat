/**
 * Inventory Management Module
 * Handles product inventory, stock levels, expiry tracking, and usage
 */

class InventoryManager {
    constructor(dbManager, authManager) {
        this.db = dbManager;
        this.auth = authManager;
        this.categories = ['Dairy', 'Meat', 'Vegetables', 'Fruits', 'Dry Goods', 'Beverages', 'Spices', 'Condiments'];
        this.locations = ['Fridge A', 'Fridge B', 'Freezer', 'Dry Store', 'Warehouse', 'Bar'];
        this.units = ['kg', 'g', 'L', 'ml', 'pieces', 'boxes', 'cans', 'bottles'];
    }

    async addProduct(productData) {
        if (!this.auth.canAccess('inventory', 'create')) {
            throw new Error('Insufficient permissions to add products');
        }

        const product = {
            ...productData,
            id: undefined, // Let the database assign ID
            createdAt: new Date().toISOString(),
            createdBy: this.auth.getCurrentUser().id,
            status: this.calculateStatus(productData),
            totalValue: (productData.quantity || 0) * (productData.costPerUnit || 0)
        };

        const productId = await this.db.add('inventory', product);
        
        await this.auth.logAction(
            this.auth.getCurrentUser().id,
            'INVENTORY_ADD',
            `Added product: ${product.name} (${product.quantity} ${product.unit})`
        );

        return productId;
    }

    async updateProduct(productId, updates) {
        if (!this.auth.canAccess('inventory', 'update')) {
            throw new Error('Insufficient permissions to update products');
        }

        const existingProduct = await this.db.get('inventory', productId);
        if (!existingProduct) {
            throw new Error('Product not found');
        }

        const updatedProduct = {
            ...existingProduct,
            ...updates,
            updatedAt: new Date().toISOString(),
            updatedBy: this.auth.getCurrentUser().id,
            status: this.calculateStatus({ ...existingProduct, ...updates }),
            totalValue: (updates.quantity !== undefined ? updates.quantity : existingProduct.quantity) * 
                       (updates.costPerUnit !== undefined ? updates.costPerUnit : existingProduct.costPerUnit)
        };

        await this.db.update('inventory', updatedProduct);
        
        await this.auth.logAction(
            this.auth.getCurrentUser().id,
            'INVENTORY_UPDATE',
            `Updated product: ${updatedProduct.name}`
        );

        return updatedProduct;
    }

    async deleteProduct(productId) {
        if (!this.auth.canAccess('inventory', 'delete')) {
            throw new Error('Insufficient permissions to delete products');
        }

        const product = await this.db.get('inventory', productId);
        if (!product) {
            throw new Error('Product not found');
        }

        await this.db.delete('inventory', productId);
        
        await this.auth.logAction(
            this.auth.getCurrentUser().id,
            'INVENTORY_DELETE',
            `Deleted product: ${product.name}`
        );
    }

    async getProduct(productId) {
        if (!this.auth.canAccess('inventory')) {
            throw new Error('Insufficient permissions to view inventory');
        }

        return await this.db.get('inventory', productId);
    }

    async getAllProducts() {
        if (!this.auth.canAccess('inventory')) {
            throw new Error('Insufficient permissions to view inventory');
        }

        const products = await this.db.getAll('inventory');
        return products.map(product => ({
            ...product,
            status: this.calculateStatus(product)
        }));
    }

    async searchProducts(filters = {}) {
        if (!this.auth.canAccess('inventory')) {
            throw new Error('Insufficient permissions to view inventory');
        }

        let products = await this.getAllProducts();

        // Apply filters
        if (filters.search) {
            const searchTerm = filters.search.toLowerCase();
            products = products.filter(product => 
                product.name.toLowerCase().includes(searchTerm) ||
                product.category.toLowerCase().includes(searchTerm) ||
                product.supplier?.toLowerCase().includes(searchTerm)
            );
        }

        if (filters.category) {
            products = products.filter(product => product.category === filters.category);
        }

        if (filters.location) {
            products = products.filter(product => product.location === filters.location);
        }

        if (filters.status) {
            products = products.filter(product => product.status === filters.status);
        }

        // Sort by expiry date (FEFO - First Expired, First Out)
        products.sort((a, b) => {
            if (!a.expiryDate && !b.expiryDate) return 0;
            if (!a.expiryDate) return 1;
            if (!b.expiryDate) return -1;
            return new Date(a.expiryDate) - new Date(b.expiryDate);
        });

        return products;
    }

    async consumeProduct(productId, quantity, reason = '') {
        if (!this.auth.canAccess('inventory', 'consume')) {
            throw new Error('Insufficient permissions to consume products');
        }

        const product = await this.db.get('inventory', productId);
        if (!product) {
            throw new Error('Product not found');
        }

        if (product.quantity < quantity) {
            throw new Error('Insufficient quantity available');
        }

        const updatedProduct = {
            ...product,
            quantity: product.quantity - quantity,
            lastUsed: new Date().toISOString(),
            totalValue: (product.quantity - quantity) * (product.costPerUnit || 0)
        };

        updatedProduct.status = this.calculateStatus(updatedProduct);

        await this.db.update('inventory', updatedProduct);

        await this.auth.logAction(
            this.auth.getCurrentUser().id,
            'INVENTORY_CONSUME',
            `Consumed ${quantity} ${product.unit} of ${product.name}. Reason: ${reason}`
        );

        return updatedProduct;
    }

    async transferProduct(productId, newLocation, quantity = null) {
        if (!this.auth.canAccess('inventory', 'transfer')) {
            throw new Error('Insufficient permissions to transfer products');
        }

        const product = await this.db.get('inventory', productId);
        if (!product) {
            throw new Error('Product not found');
        }

        if (quantity && quantity > product.quantity) {
            throw new Error('Insufficient quantity for transfer');
        }

        if (quantity && quantity < product.quantity) {
            // Partial transfer - create new entry for transferred portion
            const transferredProduct = {
                ...product,
                id: undefined,
                quantity: quantity,
                location: newLocation,
                transferredFrom: product.location,
                transferredAt: new Date().toISOString(),
                transferredBy: this.auth.getCurrentUser().id,
                totalValue: quantity * (product.costPerUnit || 0)
            };

            const newProductId = await this.db.add('inventory', transferredProduct);

            // Update original product quantity
            const updatedOriginal = {
                ...product,
                quantity: product.quantity - quantity,
                totalValue: (product.quantity - quantity) * (product.costPerUnit || 0)
            };
            updatedOriginal.status = this.calculateStatus(updatedOriginal);

            await this.db.update('inventory', updatedOriginal);

            await this.auth.logAction(
                this.auth.getCurrentUser().id,
                'INVENTORY_TRANSFER',
                `Transferred ${quantity} ${product.unit} of ${product.name} from ${product.location} to ${newLocation}`
            );

            return newProductId;
        } else {
            // Full transfer
            const updatedProduct = {
                ...product,
                location: newLocation,
                transferredFrom: product.location,
                transferredAt: new Date().toISOString(),
                transferredBy: this.auth.getCurrentUser().id
            };

            await this.db.update('inventory', updatedProduct);

            await this.auth.logAction(
                this.auth.getCurrentUser().id,
                'INVENTORY_TRANSFER',
                `Transferred ${product.name} from ${product.location} to ${newLocation}`
            );

            return productId;
        }
    }

    async restockProduct(productId, additionalQuantity, newExpiryDate = null) {
        if (!this.auth.canAccess('inventory', 'restock')) {
            throw new Error('Insufficient permissions to restock products');
        }

        const product = await this.db.get('inventory', productId);
        if (!product) {
            throw new Error('Product not found');
        }

        const updatedProduct = {
            ...product,
            quantity: product.quantity + additionalQuantity,
            lastRestocked: new Date().toISOString(),
            totalValue: (product.quantity + additionalQuantity) * (product.costPerUnit || 0)
        };

        if (newExpiryDate) {
            updatedProduct.expiryDate = newExpiryDate;
        }

        updatedProduct.status = this.calculateStatus(updatedProduct);

        await this.db.update('inventory', updatedProduct);

        await this.auth.logAction(
            this.auth.getCurrentUser().id,
            'INVENTORY_RESTOCK',
            `Restocked ${additionalQuantity} ${product.unit} of ${product.name}`
        );

        return updatedProduct;
    }

    calculateStatus(product) {
        if (!product.quantity || product.quantity <= 0) {
            return 'OUT_OF_STOCK';
        }

        if (product.quantity <= (product.minThreshold || 0)) {
            return 'LOW_STOCK';
        }

        if (product.expiryDate) {
            const today = new Date();
            const expiryDate = new Date(product.expiryDate);
            const daysUntilExpiry = Math.ceil((expiryDate - today) / (1000 * 60 * 60 * 24));

            if (daysUntilExpiry < 0) {
                return 'EXPIRED';
            }

            if (daysUntilExpiry <= 7) {
                return 'NEAR_EXPIRY';
            }
        }

        return 'OK';
    }

    async getInventoryStats() {
        if (!this.auth.canAccess('inventory')) {
            throw new Error('Insufficient permissions to view inventory stats');
        }

        const products = await this.getAllProducts();
        
        const stats = {
            totalItems: products.length,
            totalValue: products.reduce((sum, product) => sum + (product.totalValue || 0), 0),
            outOfStock: products.filter(p => p.status === 'OUT_OF_STOCK').length,
            lowStock: products.filter(p => p.status === 'LOW_STOCK').length,
            nearExpiry: products.filter(p => p.status === 'NEAR_EXPIRY').length,
            expired: products.filter(p => p.status === 'EXPIRED').length,
            byCategory: {},
            byLocation: {},
            topConsumers: []
        };

        // Group by category
        products.forEach(product => {
            if (!stats.byCategory[product.category]) {
                stats.byCategory[product.category] = { count: 0, value: 0 };
            }
            stats.byCategory[product.category].count++;
            stats.byCategory[product.category].value += product.totalValue || 0;
        });

        // Group by location
        products.forEach(product => {
            if (!stats.byLocation[product.location]) {
                stats.byLocation[product.location] = { count: 0, value: 0 };
            }
            stats.byLocation[product.location].count++;
            stats.byLocation[product.location].value += product.totalValue || 0;
        });

        return stats;
    }

    async getExpiryAlerts(days = 7) {
        if (!this.auth.canAccess('inventory')) {
            throw new Error('Insufficient permissions to view inventory');
        }

        const products = await this.getAllProducts();
        const today = new Date();
        const alertDate = new Date(today.getTime() + (days * 24 * 60 * 60 * 1000));

        return products.filter(product => {
            if (!product.expiryDate) return false;
            const expiryDate = new Date(product.expiryDate);
            return expiryDate <= alertDate && expiryDate >= today;
        }).sort((a, b) => new Date(a.expiryDate) - new Date(b.expiryDate));
    }

    async getLowStockAlerts() {
        if (!this.auth.canAccess('inventory')) {
            throw new Error('Insufficient permissions to view inventory');
        }

        const products = await this.getAllProducts();
        return products.filter(product => 
            product.status === 'LOW_STOCK' || product.status === 'OUT_OF_STOCK'
        );
    }

    async getFEFORecommendations(limit = 10) {
        if (!this.auth.canAccess('inventory')) {
            throw new Error('Insufficient permissions to view inventory');
        }

        const products = await this.getAllProducts();
        return products
            .filter(product => product.expiryDate && product.quantity > 0)
            .sort((a, b) => new Date(a.expiryDate) - new Date(b.expiryDate))
            .slice(0, limit);
    }

    getCategories() {
        return this.categories;
    }

    getLocations() {
        return this.locations;
    }

    getUnits() {
        return this.units;
    }
}

// Export for use in other modules
window.InventoryManager = InventoryManager;
