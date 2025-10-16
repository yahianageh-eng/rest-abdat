/**
 * Restaurant Management System - Main Application
 * 
 * A comprehensive client-side restaurant management system.
 * Features include inventory, menu, customer, order, staff management, and reporting.
 * 
 * Data Storage: IndexedDB with localStorage fallback
 * Security: Role-based authentication and session management
 * 
 * Structure:
 * - Modular architecture with separate modules for each feature
 * - Role-based access control
 * - Real-time dashboard updates
 * - Comprehensive reporting and analytics
 */

class RestaurantApp {
    constructor() {
        this.db = null;
        this.auth = null;
        this.inventory = null;
        this.menu = null;
        this.customers = null;
        this.orders = null;
        this.staff = null;
        this.reports = null;
        
        this.currentPage = 'dashboard';
        this.theme = localStorage.getItem('theme') || 'light';
        this.sessionTimer = null;
        
        this.init();
    }

    async init() {
        try {
            // Show loading
            this.showLoading(true);
            
            // Initialize database
            this.db = new DatabaseManager();
            await this.db.init();
            
            // Initialize authentication
            this.auth = new AuthManager(this.db);
            const hasSession = await this.auth.init();
            
            // Initialize other managers
            this.inventory = new InventoryManager(this.db, this.auth);
            this.menu = new MenuManager(this.db, this.auth, this.inventory);
            this.customers = new CustomerManager(this.db, this.auth);
            this.orders = new OrderManager(this.db, this.auth, this.menu, this.customers, this.inventory);
            this.staff = new StaffManager(this.db, this.auth);
            this.reports = new ReportsManager(this.db, this.auth, this.inventory, this.menu, this.customers, this.orders, this.staff);
            
            // Apply theme
            this.applyTheme();
            
            // Setup event listeners
            this.setupEventListeners();
            
            // Check for existing session
            if (hasSession) {
                this.showApp();
                this.updateUserInfo();
                this.setupNavigation();
                this.loadDashboard();
            } else {
                this.showLogin();
            }
            
            this.showLoading(false);
        } catch (error) {
            console.error('Failed to initialize app:', error);
            this.showToast('Failed to initialize application', 'error');
            this.showLoading(false);
        }
    }

    setupEventListeners() {
        // Login form
        document.getElementById('login-form').addEventListener('submit', (e) => {
            e.preventDefault();
            this.handleLogin();
        });

        // Logout button
        document.getElementById('logout-btn').addEventListener('click', () => {
            this.handleLogout();
        });

        // Theme toggle
        document.getElementById('theme-toggle').addEventListener('click', () => {
            this.toggleTheme();
        });

        // Navigation buttons
        document.querySelectorAll('.nav-btn').forEach(btn => {
            btn.addEventListener('click', (e) => {
                const page = e.target.dataset.page;
                this.navigateToPage(page);
            });
        });

        // Settings button
        document.getElementById('settings-btn').addEventListener('click', () => {
            this.showSettingsModal();
        });

        // Modal overlay click to close
        document.getElementById('modal-overlay').addEventListener('click', (e) => {
            if (e.target.id === 'modal-overlay') {
                this.closeModal();
            }
        });

        // Keyboard shortcuts
        document.addEventListener('keydown', (e) => {
            if (e.ctrlKey || e.metaKey) {
                switch (e.key) {
                    case 'l':
                        e.preventDefault();
                        if (this.auth.isAuthenticated()) {
                            this.handleLogout();
                        }
                        break;
                    case 'd':
                        e.preventDefault();
                        this.navigateToPage('dashboard');
                        break;
                }
            }
            if (e.key === 'Escape') {
                this.closeModal();
            }
        });

        // Activity detection for session extension
        ['mousedown', 'mousemove', 'keypress', 'scroll', 'touchstart'].forEach(event => {
            document.addEventListener(event, () => {
                if (this.auth && this.auth.isAuthenticated()) {
                    this.auth.extendSession();
                }
            }, { passive: true });
        });
    }

    async handleLogin() {
        try {
            this.showLoading(true);
            
            const email = document.getElementById('email').value;
            const password = document.getElementById('password').value;
            
            const user = await this.auth.login(email, password);
            
            this.showApp();
            this.updateUserInfo();
            this.setupNavigation();
            this.loadDashboard();
            
            this.showToast(`Welcome back, ${user.name}!`, 'success');
            
        } catch (error) {
            console.error('Login failed:', error);
            this.showToast(error.message, 'error');
        } finally {
            this.showLoading(false);
        }
    }

    handleLogout() {
        this.auth.logout();
        this.showLogin();
        this.showToast('Logged out successfully', 'info');
    }

    showLogin() {
        document.getElementById('login-screen').style.display = 'flex';
        document.getElementById('app').style.display = 'none';
    }

    showApp() {
        document.getElementById('login-screen').style.display = 'none';
        document.getElementById('app').style.display = 'flex';
    }

    updateUserInfo() {
        const user = this.auth.getCurrentUser();
        if (user) {
            const userInfo = document.getElementById('user-info');
            userInfo.textContent = `${user.name} (${this.auth.getRoleDisplayName(user.role)})`;
        }
    }

    setupNavigation() {
        const user = this.auth.getCurrentUser();
        const navButtons = document.querySelectorAll('.nav-btn');
        
        navButtons.forEach(btn => {
            const page = btn.dataset.page;
            let hasAccess = true;
            
            // Check permissions for each page
            switch (page) {
                case 'users':
                    hasAccess = this.auth.hasPermission('*');
                    break;
                case 'staff':
                case 'payroll':
                    hasAccess = this.auth.canAccess('payroll') || this.auth.hasPermission('*');
                    break;
                case 'reports':
                    hasAccess = this.auth.canAccess('reports');
                    break;
                case 'inventory':
                    hasAccess = this.auth.canAccess('inventory');
                    break;
                case 'menu':
                    hasAccess = this.auth.canAccess('menu');
                    break;
                case 'customers':
                    hasAccess = this.auth.canAccess('customers');
                    break;
                case 'orders':
                    hasAccess = this.auth.canAccess('orders');
                    break;
                default:
                    hasAccess = true;
            }
            
            btn.style.display = hasAccess ? 'block' : 'none';
        });
    }

    navigateToPage(page) {
        // Hide all pages
        document.querySelectorAll('.page').forEach(p => {
            p.classList.remove('active');
        });
        
        // Remove active class from nav buttons
        document.querySelectorAll('.nav-btn').forEach(btn => {
            btn.classList.remove('active');
        });
        
        // Show selected page
        const pageElement = document.getElementById(`${page}-page`);
        if (pageElement) {
            pageElement.classList.add('active');
            this.currentPage = page;
            
            // Add active class to nav button
            const navBtn = document.querySelector(`[data-page="${page}"]`);
            if (navBtn) {
                navBtn.classList.add('active');
            }
            
            // Load page content
            this.loadPageContent(page);
        }
    }

    async loadPageContent(page) {
        try {
            switch (page) {
                case 'dashboard':
                    await this.loadDashboard();
                    break;
                case 'inventory':
                    await this.loadInventory();
                    break;
                case 'menu':
                    await this.loadMenu();
                    break;
                case 'customers':
                    await this.loadCustomers();
                    break;
                case 'orders':
                    await this.loadOrders();
                    break;
                case 'staff':
                    await this.loadStaff();
                    break;
                case 'reports':
                    await this.loadReports();
                    break;
                case 'users':
                    await this.loadUsers();
                    break;
            }
        } catch (error) {
            console.error(`Failed to load ${page}:`, error);
            this.showToast(`Failed to load ${page}`, 'error');
        }
    }

    async loadDashboard() {
        try {
            // Load dashboard KPIs
            const today = new Date().toISOString().split('T')[0];
            
            // Today's sales
            const todayOrders = await this.orders.getOrdersByDate(new Date());
            const todaySales = todayOrders
                .filter(order => order.status === 'completed')
                .reduce((sum, order) => sum + order.total, 0);
            
            // Active orders
            const activeOrders = await this.orders.getActiveOrders();
            
            // Inventory stats
            const inventoryStats = await this.inventory.getInventoryStats();
            
            // Staff on duty
            const staffOnDuty = await this.staff.getCurrentlyWorking();
            
            // Update KPI cards
            document.getElementById('today-sales').textContent = `$${todaySales.toFixed(2)}`;
            document.getElementById('active-orders').textContent = activeOrders.length;
            document.getElementById('inventory-value').textContent = `$${inventoryStats.totalValue.toFixed(2)}`;
            document.getElementById('low-stock').textContent = inventoryStats.lowStock;
            document.getElementById('staff-on-duty').textContent = staffOnDuty.length;
            
            // Load recent orders
            this.loadRecentOrders(todayOrders.slice(0, 5));
            
            // Load inventory alerts
            this.loadInventoryAlerts();
            
            // Load top menu items
            this.loadTopMenuItems();
            
        } catch (error) {
            console.error('Failed to load dashboard:', error);
        }
    }

    loadRecentOrders(orders) {
        const container = document.getElementById('recent-orders');
        if (orders.length === 0) {
            container.innerHTML = '<p>No recent orders</p>';
            return;
        }
        
        container.innerHTML = orders.map(order => `
            <div class="order-item">
                <div class="order-info">
                    <strong>#${order.orderNumber}</strong>
                    <span class="order-type">${order.orderType.replace('_', ' ')}</span>
                </div>
                <div class="order-details">
                    <span class="order-total">$${order.total.toFixed(2)}</span>
                    <span class="order-status status-${order.status}">${order.status}</span>
                </div>
            </div>
        `).join('');
    }

    async loadInventoryAlerts() {
        try {
            const lowStockItems = await this.inventory.getLowStockAlerts();
            const expiringItems = await this.inventory.getExpiryAlerts(3);
            
            const container = document.getElementById('inventory-alerts');
            const alerts = [];
            
            lowStockItems.forEach(item => {
                alerts.push(`<div class="alert alert-warning">Low stock: ${item.name} (${item.quantity} ${item.unit})</div>`);
            });
            
            expiringItems.forEach(item => {
                const daysLeft = Math.ceil((new Date(item.expiryDate) - new Date()) / (1000 * 60 * 60 * 24));
                alerts.push(`<div class="alert alert-danger">Expiring: ${item.name} (${daysLeft} days)</div>`);
            });
            
            container.innerHTML = alerts.length > 0 ? alerts.join('') : '<p>No alerts</p>';
        } catch (error) {
            console.error('Failed to load inventory alerts:', error);
        }
    }

    async loadTopMenuItems() {
        try {
            const topItems = await this.menu.getPopularItems(5);
            const container = document.getElementById('top-menu-items');
            
            if (topItems.length === 0) {
                container.innerHTML = '<p>No menu data available</p>';
                return;
            }
            
            container.innerHTML = topItems.map(item => `
                <div class="top-item">
                    <div class="item-info">
                        <strong>${item.name}</strong>
                        <span class="item-category">${item.category}</span>
                    </div>
                    <div class="item-stats">
                        <span class="item-orders">${item.timesOrdered} orders</span>
                        <span class="item-revenue">$${(item.revenue || 0).toFixed(2)}</span>
                    </div>
                </div>
            `).join('');
        } catch (error) {
            console.error('Failed to load top menu items:', error);
        }
    }

    async loadInventory() {
        // Implementation for inventory page
        console.log('Loading inventory page...');
    }

    async loadMenu() {
        // Implementation for menu page
        console.log('Loading menu page...');
    }

    async loadCustomers() {
        // Implementation for customers page
        console.log('Loading customers page...');
    }

    async loadOrders() {
        // Implementation for orders page
        console.log('Loading orders page...');
    }

    async loadStaff() {
        // Implementation for staff page
        console.log('Loading staff page...');
    }

    async loadReports() {
        // Implementation for reports page
        console.log('Loading reports page...');
    }

    async loadUsers() {
        // Implementation for users page (admin only)
        console.log('Loading users page...');
    }

    toggleTheme() {
        this.theme = this.theme === 'light' ? 'dark' : 'light';
        this.applyTheme();
        localStorage.setItem('theme', this.theme);
    }

    applyTheme() {
        document.body.classList.toggle('dark-theme', this.theme === 'dark');
        const themeToggle = document.getElementById('theme-toggle');
        if (themeToggle) {
            themeToggle.textContent = this.theme === 'dark' ? '☀️' : '🌙';
        }
    }

    showSettingsModal() {
        const modalContent = `
            <div class="modal-header">
                <h3>Settings</h3>
                <button class="modal-close" onclick="app.closeModal()">&times;</button>
            </div>
            <div class="modal-body">
                <form id="settings-form">
                    <div class="form-group">
                        <label for="session-timeout">Session Timeout (minutes)</label>
                        <input type="number" id="session-timeout" min="5" max="480" value="30">
                    </div>
                    <div class="form-group">
                        <label for="theme-setting">Theme</label>
                        <select id="theme-setting">
                            <option value="light" ${this.theme === 'light' ? 'selected' : ''}>Light</option>
                            <option value="dark" ${this.theme === 'dark' ? 'selected' : ''}>Dark</option>
                        </select>
                    </div>
                    <div class="form-group">
                        <label for="current-password">Current Password</label>
                        <input type="password" id="current-password" placeholder="Enter current password">
                    </div>
                    <div class="form-group">
                        <label for="new-password">New Password</label>
                        <input type="password" id="new-password" placeholder="Enter new password">
                    </div>
                    <div class="form-group">
                        <label for="confirm-password">Confirm New Password</label>
                        <input type="password" id="confirm-password" placeholder="Confirm new password">
                    </div>
                </form>
            </div>
            <div class="modal-footer">
                <button type="button" class="btn btn-secondary" onclick="app.closeModal()">Cancel</button>
                <button type="button" class="btn btn-primary" onclick="app.saveSettings()">Save Settings</button>
            </div>
        `;
        
        this.showModal(modalContent);
    }

    async saveSettings() {
        try {
            const themeSelect = document.getElementById('theme-setting');
            const currentPassword = document.getElementById('current-password').value;
            const newPassword = document.getElementById('new-password').value;
            const confirmPassword = document.getElementById('confirm-password').value;
            
            // Update theme
            if (themeSelect.value !== this.theme) {
                this.theme = themeSelect.value;
                this.applyTheme();
                localStorage.setItem('theme', this.theme);
            }
            
            // Change password if provided
            if (currentPassword && newPassword) {
                if (newPassword !== confirmPassword) {
                    throw new Error('New passwords do not match');
                }
                
                await this.auth.changePassword(currentPassword, newPassword);
                this.showToast('Password changed successfully', 'success');
            }
            
            this.closeModal();
            this.showToast('Settings saved successfully', 'success');
            
        } catch (error) {
            console.error('Failed to save settings:', error);
            this.showToast(error.message, 'error');
        }
    }

    showModal(content) {
        const modalContainer = document.getElementById('modal-container');
        modalContainer.innerHTML = content;
        document.getElementById('modal-overlay').style.display = 'flex';
    }

    closeModal() {
        document.getElementById('modal-overlay').style.display = 'none';
    }

    showLoading(show) {
        document.getElementById('loading').style.display = show ? 'flex' : 'none';
    }

    showToast(message, type = 'info') {
        const toast = document.createElement('div');
        toast.className = `toast toast-${type}`;
        toast.textContent = message;
        
        const container = document.getElementById('toast-container');
        container.appendChild(toast);
        
        // Animate in
        setTimeout(() => toast.classList.add('show'), 100);
        
        // Remove after 5 seconds
        setTimeout(() => {
            toast.classList.remove('show');
            setTimeout(() => container.removeChild(toast), 300);
        }, 5000);
    }

    // Utility methods
    formatCurrency(amount) {
        return new Intl.NumberFormat('en-US', {
            style: 'currency',
            currency: 'USD'
        }).format(amount);
    }

    formatDate(date) {
        return new Intl.DateTimeFormat('en-US', {
            year: 'numeric',
            month: 'short',
            day: 'numeric'
        }).format(new Date(date));
    }

    formatDateTime(date) {
        return new Intl.DateTimeFormat('en-US', {
            year: 'numeric',
            month: 'short',
            day: 'numeric',
            hour: '2-digit',
            minute: '2-digit'
        }).format(new Date(date));
    }
}

// Initialize the application when DOM is loaded
let app;
document.addEventListener('DOMContentLoaded', () => {
    app = new RestaurantApp();
});

// Export for global access
window.app = app;
