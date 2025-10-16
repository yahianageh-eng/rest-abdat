/**
 * Authentication Module
 * Handles user login, role-based access, and session management
 */

class AuthManager {
    constructor(dbManager) {
        this.db = dbManager;
        this.currentUser = null;
        this.sessionTimeout = null;
        this.sessionDuration = 30 * 60 * 1000; // 30 minutes
        this.roles = {
            ADMIN: 'admin',
            MANAGER: 'manager',
            STAFF: 'staff'
        };
        this.permissions = {
            [this.roles.ADMIN]: ['*'], // Full access
            [this.roles.MANAGER]: ['inventory', 'menu', 'orders', 'payroll', 'reports', 'customers'],
            [this.roles.STAFF]: ['orders_create', 'orders_view', 'inventory_view', 'menu_view']
        };
    }

    async init() {
        // Create default admin user if no users exist
        const users = await this.db.getAll('users');
        if (users.length === 0) {
            await this.createDefaultUsers();
        }
        
        // Check for existing session
        const savedSession = localStorage.getItem('restaurant_session');
        if (savedSession) {
            const session = JSON.parse(savedSession);
            if (Date.now() < session.expires) {
                this.currentUser = session.user;
                this.startSessionTimer();
                return true;
            } else {
                localStorage.removeItem('restaurant_session');
            }
        }
        return false;
    }

    async createDefaultUsers() {
        const defaultUsers = [
            {
                name: 'System Administrator',
                email: 'admin@restaurant.com',
                password: await this.hashPassword('admin123'),
                role: this.roles.ADMIN,
                active: true,
                createdAt: new Date().toISOString()
            },
            {
                name: 'Restaurant Manager',
                email: 'manager@restaurant.com',
                password: await this.hashPassword('manager123'),
                role: this.roles.MANAGER,
                active: true,
                createdAt: new Date().toISOString()
            },
            {
                name: 'Staff Member',
                email: 'staff@restaurant.com',
                password: await this.hashPassword('staff123'),
                role: this.roles.STAFF,
                active: true,
                createdAt: new Date().toISOString()
            }
        ];

        for (const user of defaultUsers) {
            await this.db.add('users', user);
        }

        // Log the creation
        await this.logAction(null, 'SYSTEM_INIT', 'Default users created');
    }

    async hashPassword(password) {
        // Simple hash for demo purposes - in production, use proper crypto
        let hash = 0;
        for (let i = 0; i < password.length; i++) {
            const char = password.charCodeAt(i);
            hash = ((hash << 5) - hash) + char;
            hash = hash & hash; // Convert to 32-bit integer
        }
        return Math.abs(hash).toString(16);
    }

    async login(email, password) {
        try {
            const users = await this.db.query('users', 'email', email);
            if (users.length === 0) {
                throw new Error('Invalid email or password');
            }

            const user = users[0];
            if (!user.active) {
                throw new Error('Account is deactivated');
            }

            const hashedPassword = await this.hashPassword(password);
            if (user.password !== hashedPassword) {
                throw new Error('Invalid email or password');
            }

            // Create session
            this.currentUser = {
                id: user.id,
                name: user.name,
                email: user.email,
                role: user.role
            };

            const session = {
                user: this.currentUser,
                expires: Date.now() + this.sessionDuration,
                loginTime: new Date().toISOString()
            };

            localStorage.setItem('restaurant_session', JSON.stringify(session));
            this.startSessionTimer();

            // Log successful login
            await this.logAction(user.id, 'LOGIN', 'User logged in successfully');

            return this.currentUser;
        } catch (error) {
            // Log failed login attempt
            await this.logAction(null, 'LOGIN_FAILED', `Failed login attempt for email: ${email}`);
            throw error;
        }
    }

    logout() {
        if (this.currentUser) {
            this.logAction(this.currentUser.id, 'LOGOUT', 'User logged out');
        }
        
        this.currentUser = null;
        localStorage.removeItem('restaurant_session');
        
        if (this.sessionTimeout) {
            clearTimeout(this.sessionTimeout);
            this.sessionTimeout = null;
        }
    }

    startSessionTimer() {
        if (this.sessionTimeout) {
            clearTimeout(this.sessionTimeout);
        }

        this.sessionTimeout = setTimeout(() => {
            this.logout();
            alert('Session expired. Please log in again.');
            window.location.reload();
        }, this.sessionDuration);
    }

    extendSession() {
        if (this.currentUser) {
            const session = {
                user: this.currentUser,
                expires: Date.now() + this.sessionDuration,
                loginTime: JSON.parse(localStorage.getItem('restaurant_session')).loginTime
            };
            localStorage.setItem('restaurant_session', JSON.stringify(session));
            this.startSessionTimer();
        }
    }

    hasPermission(permission) {
        if (!this.currentUser) return false;
        
        const userPermissions = this.permissions[this.currentUser.role];
        return userPermissions.includes('*') || userPermissions.includes(permission);
    }

    canAccess(module, action = 'view') {
        if (!this.currentUser) return false;
        
        const permission = action === 'view' ? module : `${module}_${action}`;
        return this.hasPermission(permission);
    }

    async createUser(userData) {
        if (!this.hasPermission('*')) {
            throw new Error('Insufficient permissions to create users');
        }

        // Check if email already exists
        const existingUsers = await this.db.query('users', 'email', userData.email);
        if (existingUsers.length > 0) {
            throw new Error('Email already exists');
        }

        const newUser = {
            ...userData,
            password: await this.hashPassword(userData.password),
            active: true,
            createdAt: new Date().toISOString(),
            createdBy: this.currentUser.id
        };

        const userId = await this.db.add('users', newUser);
        await this.logAction(this.currentUser.id, 'USER_CREATE', `Created user: ${userData.email}`);
        
        return userId;
    }

    async updateUser(userId, updates) {
        if (!this.hasPermission('*')) {
            throw new Error('Insufficient permissions to update users');
        }

        const user = await this.db.get('users', userId);
        if (!user) {
            throw new Error('User not found');
        }

        const updatedUser = {
            ...user,
            ...updates,
            updatedAt: new Date().toISOString(),
            updatedBy: this.currentUser.id
        };

        if (updates.password) {
            updatedUser.password = await this.hashPassword(updates.password);
        }

        await this.db.update('users', updatedUser);
        await this.logAction(this.currentUser.id, 'USER_UPDATE', `Updated user: ${user.email}`);
    }

    async changePassword(currentPassword, newPassword) {
        if (!this.currentUser) {
            throw new Error('Not authenticated');
        }

        const user = await this.db.get('users', this.currentUser.id);
        const hashedCurrentPassword = await this.hashPassword(currentPassword);
        
        if (user.password !== hashedCurrentPassword) {
            throw new Error('Current password is incorrect');
        }

        const updatedUser = {
            ...user,
            password: await this.hashPassword(newPassword),
            passwordChangedAt: new Date().toISOString()
        };

        await this.db.update('users', updatedUser);
        await this.logAction(this.currentUser.id, 'PASSWORD_CHANGE', 'Password changed successfully');
    }

    async getAllUsers() {
        if (!this.hasPermission('*')) {
            throw new Error('Insufficient permissions to view users');
        }

        const users = await this.db.getAll('users');
        // Remove password from response
        return users.map(user => {
            const { password, ...userWithoutPassword } = user;
            return userWithoutPassword;
        });
    }

    async logAction(userId, action, details) {
        const logEntry = {
            userId: userId || 'system',
            action,
            details,
            timestamp: new Date().toISOString(),
            userAgent: navigator.userAgent,
            ip: 'localhost' // In a real app, you'd get the actual IP
        };

        await this.db.add('auditLog', logEntry);
    }

    getCurrentUser() {
        return this.currentUser;
    }

    isAuthenticated() {
        return this.currentUser !== null;
    }

    getRole() {
        return this.currentUser ? this.currentUser.role : null;
    }

    getRoleDisplayName(role) {
        const roleNames = {
            [this.roles.ADMIN]: 'Administrator',
            [this.roles.MANAGER]: 'Manager',
            [this.roles.STAFF]: 'Staff Member'
        };
        return roleNames[role] || role;
    }
}

// Export for use in other modules
window.AuthManager = AuthManager;
