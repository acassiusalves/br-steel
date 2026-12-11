"use client";

import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import { pagePermissions } from '@/lib/permissions';
import type { User } from '@/types/user';

interface AuthContextType {
    user: User | null;
    permissions: Record<string, string[]>;
    inactivePages: string[];
    isAuthenticated: boolean;
    isLoading: boolean;
    /** `badge`: entra pelo código do crachá em vez do e-mail. */
    login: (identifier: string, password: string, kind?: 'email' | 'badge') => Promise<{ success: boolean; mustChangePassword?: boolean; role?: string; permissions?: Record<string, string[]>; inactivePages?: string[]; error?: string }>;
    /** Encerra a sessão; a promessa resolve quando o servidor apagou o cookie (ou a chamada falhou). */
    logout: () => Promise<void>;
    refreshPermissions: () => Promise<void>;
    updateUser: (userData: Partial<User>) => void;
}

const AuthContext = createContext<AuthContextType | null>(null);

// Chaves do localStorage
const STORAGE_KEYS = {
    isAuthenticated: 'isAuthenticated',
    userEmail: 'userEmail',
    userData: 'userData',
    permissions: 'permissions',
    inactivePages: 'inactivePages',
};

export function AuthProvider({ children }: { children: React.ReactNode }) {
    const [user, setUser] = useState<User | null>(null);
    const [permissions, setPermissions] = useState<Record<string, string[]>>(pagePermissions);
    const [inactivePages, setInactivePages] = useState<string[]>([]);
    const [isAuthenticated, setIsAuthenticated] = useState(false);
    const [isLoading, setIsLoading] = useState(true);

    // A sessão e as permissões são sempre confirmadas pelo servidor.
    useEffect(() => {
        const loadFromStorage = async () => {
            try {
                const response = await fetch('/api/auth/me', { cache: 'no-store' });
                if (response.ok) {
                    const data = await response.json();
                    if (data?.ok && data?.user) {
                        setUser(data.user);
                        setPermissions(data.permissions || pagePermissions);
                        setInactivePages(data.inactivePages || []);
                        setIsAuthenticated(true);
                        saveToStorage(data.user, data.permissions || pagePermissions, data.inactivePages || []);
                    }
                } else {
                    setUser(null);
                    setIsAuthenticated(false);
                    clearStorage();
                }
            } catch (error) {
                console.error('Erro ao confirmar a sessão:', error);
                setUser(null);
                setIsAuthenticated(false);
                clearStorage();
            } finally {
                setIsLoading(false);
            }
        };

        loadFromStorage();
    }, []);

    const clearStorage = () => {
        Object.values(STORAGE_KEYS).forEach(key => localStorage.removeItem(key));
    };

    const saveToStorage = (userData: User, perms: Record<string, string[]>, inactive: string[]) => {
        localStorage.setItem(STORAGE_KEYS.isAuthenticated, 'true');
        localStorage.setItem(STORAGE_KEYS.userEmail, userData.email);
        localStorage.setItem(STORAGE_KEYS.userData, JSON.stringify(userData));
        localStorage.setItem(STORAGE_KEYS.permissions, JSON.stringify(perms));
        localStorage.setItem(STORAGE_KEYS.inactivePages, JSON.stringify(inactive));
    };

    const login = useCallback(async (identifier: string, password: string, kind: 'email' | 'badge' = 'email'): Promise<{ success: boolean; mustChangePassword?: boolean; role?: string; permissions?: Record<string, string[]>; inactivePages?: string[]; error?: string }> => {
        try {
            const response = await fetch('/api/auth/login', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(kind === 'badge' ? { badge: identifier, password } : { email: identifier, password }),
            });
            const data = await response.json().catch(() => ({}));
            if (!response.ok || !data?.ok) {
                return { success: false, error: data?.error || 'Usuário ou senha inválidos' };
            }

            // Salva no state
            setUser(data.user);
            setPermissions(data.permissions || pagePermissions);
            setInactivePages(data.inactivePages || []);
            setIsAuthenticated(true);

            // Salva no localStorage para persistência
            saveToStorage(data.user, data.permissions || pagePermissions, data.inactivePages || []);

            return {
                success: true,
                mustChangePassword: data.user?.mustChangePassword,
                role: data.user?.role,
                // A tela inicial depende das permissões do papel (chamados nº 3 e 4).
                permissions: data.permissions || pagePermissions,
                inactivePages: data.inactivePages || [],
            };
        } catch (error) {
            console.error('Erro no login:', error);
            return { success: false, error: 'Erro ao fazer login' };
        }
    }, []);

    const logout = useCallback(() => {
        setUser(null);
        setPermissions(pagePermissions);
        setInactivePages([]);
        setIsAuthenticated(false);
        clearStorage();
        return fetch('/api/auth/logout', { method: 'POST' }).then(() => undefined, () => undefined);
    }, []);

    const refreshPermissions = useCallback(async () => {
        const response = await fetch('/api/auth/me', { cache: 'no-store' });
        const data = await response.json().catch(() => ({}));
        if (!response.ok || !data?.ok) {
            setPermissions(pagePermissions);
            setInactivePages([]);
            setUser(null);
            setIsAuthenticated(false);
            clearStorage();
            return;
        }

        const appPerms = data.permissions || pagePermissions;
        const inactive = data.inactivePages || [];
        setPermissions(appPerms);
        setInactivePages(inactive);
        if (data.user) setUser(data.user);

        // Atualiza localStorage
        localStorage.setItem(STORAGE_KEYS.permissions, JSON.stringify(appPerms));
        localStorage.setItem(STORAGE_KEYS.inactivePages, JSON.stringify(inactive));
    }, []);

    const updateUser = useCallback((userData: Partial<User>) => {
        setUser(prev => {
            if (!prev) return prev;
            const updated = { ...prev, ...userData };
            localStorage.setItem(STORAGE_KEYS.userData, JSON.stringify(updated));
            return updated;
        });
    }, []);

    const value: AuthContextType = {
        user,
        permissions,
        inactivePages,
        isAuthenticated,
        isLoading,
        login,
        logout,
        refreshPermissions,
        updateUser,
    };

    return (
        <AuthContext.Provider value={value}>
            {children}
        </AuthContext.Provider>
    );
}

export function useAuth() {
    const context = useContext(AuthContext);
    if (!context) {
        throw new Error('useAuth deve ser usado dentro de um AuthProvider');
    }
    return context;
}
