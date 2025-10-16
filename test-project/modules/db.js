/**
 * IndexedDB Wrapper Utility
 * Provides a clean interface for database operations with fallback to localStorage
 */

class DatabaseManager {
    constructor() {
        this.dbName = 'RestaurantManagementDB';
        this.version = 1;
        this.db = null;
        this.isIndexedDBSupported = 'indexedDB' in window;
    }

    async init() {
        if (this.isIndexedDBSupported) {
            return this.initIndexedDB();
        } else {
            return this.initLocalStorage();
        }
    }

    async initIndexedDB() {
        return new Promise((resolve, reject) => {
            const request = indexedDB.open(this.dbName, this.version);

            request.onerror = () => reject(request.error);
            request.onsuccess = () => {
                this.db = request.result;
                resolve();
            };

            request.onupgradeneeded = (event) => {
                const db = event.target.result;

                // Users store
                if (!db.objectStoreNames.contains('users')) {
                    const userStore = db.createObjectStore('users', { keyPath: 'id', autoIncrement: true });
                    userStore.createIndex('email', 'email', { unique: true });
                    userStore.createIndex('role', 'role', { unique: false });
                }

                // Inventory store
                if (!db.objectStoreNames.contains('inventory')) {
                    const inventoryStore = db.createObjectStore('inventory', { keyPath: 'id', autoIncrement: true });
                    inventoryStore.createIndex('name', 'name', { unique: false });
                    inventoryStore.createIndex('category', 'category', { unique: false });
                    inventoryStore.createIndex('location', 'location', { unique: false });
                    inventoryStore.createIndex('expiryDate', 'expiryDate', { unique: false });
                }

                // Menu store
                if (!db.objectStoreNames.contains('menu')) {
                    const menuStore = db.createObjectStore('menu', { keyPath: 'id', autoIncrement: true });
                    menuStore.createIndex('category', 'category', { unique: false });
                    menuStore.createIndex('status', 'status', { unique: false });
                }

                // Customers store
                if (!db.objectStoreNames.contains('customers')) {
                    const customerStore = db.createObjectStore('customers', { keyPath: 'id', autoIncrement: true });
                    customerStore.createIndex('phone', 'phone', { unique: true });
                    customerStore.createIndex('email', 'email', { unique: false });
                }

                // Orders store
                if (!db.objectStoreNames.contains('orders')) {
                    const orderStore = db.createObjectStore('orders', { keyPath: 'id', autoIncrement: true });
                    orderStore.createIndex('customerId', 'customerId', { unique: false });
                    orderStore.createIndex('orderType', 'orderType', { unique: false });
                    orderStore.createIndex('status', 'status', { unique: false });
                    orderStore.createIndex('timestamp', 'timestamp', { unique: false });
                }

                // Staff store
                if (!db.objectStoreNames.contains('staff')) {
                    const staffStore = db.createObjectStore('staff', { keyPath: 'id', autoIncrement: true });
                    staffStore.createIndex('role', 'role', { unique: false });
                    staffStore.createIndex('status', 'status', { unique: false });
                }

                // Transactions store
                if (!db.objectStoreNames.contains('transactions')) {
                    const transactionStore = db.createObjectStore('transactions', { keyPath: 'id', autoIncrement: true });
                    transactionStore.createIndex('orderId', 'orderId', { unique: false });
                    transactionStore.createIndex('customerId', 'customerId', { unique: false });
                    transactionStore.createIndex('timestamp', 'timestamp', { unique: false });
                }

                // Audit log store
                if (!db.objectStoreNames.contains('auditLog')) {
                    const auditStore = db.createObjectStore('auditLog', { keyPath: 'id', autoIncrement: true });
                    auditStore.createIndex('userId', 'userId', { unique: false });
                    auditStore.createIndex('action', 'action', { unique: false });
                    auditStore.createIndex('timestamp', 'timestamp', { unique: false });
                }

                // Settings store
                if (!db.objectStoreNames.contains('settings')) {
                    db.createObjectStore('settings', { keyPath: 'key' });
                }
            };
        });
    }

    initLocalStorage() {
        // Initialize localStorage structure if not exists
        const stores = ['users', 'inventory', 'menu', 'customers', 'orders', 'staff', 'transactions', 'auditLog', 'settings'];
        stores.forEach(store => {
            if (!localStorage.getItem(store)) {
                localStorage.setItem(store, JSON.stringify([]));
            }
        });
        return Promise.resolve();
    }

    async add(storeName, data) {
        if (this.isIndexedDBSupported) {
            return this.addIndexedDB(storeName, data);
        } else {
            return this.addLocalStorage(storeName, data);
        }
    }

    async addIndexedDB(storeName, data) {
        return new Promise((resolve, reject) => {
            const transaction = this.db.transaction([storeName], 'readwrite');
            const store = transaction.objectStore(storeName);
            const request = store.add(data);

            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error);
        });
    }

    addLocalStorage(storeName, data) {
        const items = JSON.parse(localStorage.getItem(storeName) || '[]');
        const id = Date.now() + Math.random();
        const newItem = { ...data, id };
        items.push(newItem);
        localStorage.setItem(storeName, JSON.stringify(items));
        return Promise.resolve(id);
    }

    async get(storeName, id) {
        if (this.isIndexedDBSupported) {
            return this.getIndexedDB(storeName, id);
        } else {
            return this.getLocalStorage(storeName, id);
        }
    }

    async getIndexedDB(storeName, id) {
        return new Promise((resolve, reject) => {
            const transaction = this.db.transaction([storeName], 'readonly');
            const store = transaction.objectStore(storeName);
            const request = store.get(id);

            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error);
        });
    }

    getLocalStorage(storeName, id) {
        const items = JSON.parse(localStorage.getItem(storeName) || '[]');
        const item = items.find(item => item.id === id);
        return Promise.resolve(item);
    }

    async getAll(storeName) {
        if (this.isIndexedDBSupported) {
            return this.getAllIndexedDB(storeName);
        } else {
            return this.getAllLocalStorage(storeName);
        }
    }

    async getAllIndexedDB(storeName) {
        return new Promise((resolve, reject) => {
            const transaction = this.db.transaction([storeName], 'readonly');
            const store = transaction.objectStore(storeName);
            const request = store.getAll();

            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error);
        });
    }

    getAllLocalStorage(storeName) {
        const items = JSON.parse(localStorage.getItem(storeName) || '[]');
        return Promise.resolve(items);
    }

    async update(storeName, data) {
        if (this.isIndexedDBSupported) {
            return this.updateIndexedDB(storeName, data);
        } else {
            return this.updateLocalStorage(storeName, data);
        }
    }

    async updateIndexedDB(storeName, data) {
        return new Promise((resolve, reject) => {
            const transaction = this.db.transaction([storeName], 'readwrite');
            const store = transaction.objectStore(storeName);
            const request = store.put(data);

            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error);
        });
    }

    updateLocalStorage(storeName, data) {
        const items = JSON.parse(localStorage.getItem(storeName) || '[]');
        const index = items.findIndex(item => item.id === data.id);
        if (index !== -1) {
            items[index] = data;
            localStorage.setItem(storeName, JSON.stringify(items));
        }
        return Promise.resolve(data.id);
    }

    async delete(storeName, id) {
        if (this.isIndexedDBSupported) {
            return this.deleteIndexedDB(storeName, id);
        } else {
            return this.deleteLocalStorage(storeName, id);
        }
    }

    async deleteIndexedDB(storeName, id) {
        return new Promise((resolve, reject) => {
            const transaction = this.db.transaction([storeName], 'readwrite');
            const store = transaction.objectStore(storeName);
            const request = store.delete(id);

            request.onsuccess = () => resolve();
            request.onerror = () => reject(request.error);
        });
    }

    deleteLocalStorage(storeName, id) {
        const items = JSON.parse(localStorage.getItem(storeName) || '[]');
        const filteredItems = items.filter(item => item.id !== id);
        localStorage.setItem(storeName, JSON.stringify(filteredItems));
        return Promise.resolve();
    }

    async query(storeName, indexName, value) {
        if (this.isIndexedDBSupported) {
            return this.queryIndexedDB(storeName, indexName, value);
        } else {
            return this.queryLocalStorage(storeName, indexName, value);
        }
    }

    async queryIndexedDB(storeName, indexName, value) {
        return new Promise((resolve, reject) => {
            const transaction = this.db.transaction([storeName], 'readonly');
            const store = transaction.objectStore(storeName);
            const index = store.index(indexName);
            const request = index.getAll(value);

            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error);
        });
    }

    queryLocalStorage(storeName, indexName, value) {
        const items = JSON.parse(localStorage.getItem(storeName) || '[]');
        const results = items.filter(item => item[indexName] === value);
        return Promise.resolve(results);
    }

    async clear(storeName) {
        if (this.isIndexedDBSupported) {
            return this.clearIndexedDB(storeName);
        } else {
            return this.clearLocalStorage(storeName);
        }
    }

    async clearIndexedDB(storeName) {
        return new Promise((resolve, reject) => {
            const transaction = this.db.transaction([storeName], 'readwrite');
            const store = transaction.objectStore(storeName);
            const request = store.clear();

            request.onsuccess = () => resolve();
            request.onerror = () => reject(request.error);
        });
    }

    clearLocalStorage(storeName) {
        localStorage.setItem(storeName, JSON.stringify([]));
        return Promise.resolve();
    }

    async exportData() {
        const data = {};
        const stores = ['users', 'inventory', 'menu', 'customers', 'orders', 'staff', 'transactions', 'auditLog', 'settings'];
        
        for (const store of stores) {
            data[store] = await this.getAll(store);
        }
        
        return data;
    }

    async importData(data) {
        for (const [storeName, items] of Object.entries(data)) {
            await this.clear(storeName);
            for (const item of items) {
                await this.add(storeName, item);
            }
        }
    }
}

// Export for use in other modules
window.DatabaseManager = DatabaseManager;
