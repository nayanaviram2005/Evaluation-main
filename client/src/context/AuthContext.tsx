import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { api, getToken, setToken } from '~/lib/api';
import { e2ee } from '~/crypto/service';
import type { User } from '~/types';

interface AuthValue {
	user: User | null;
	loading: boolean;
	token: string | null;
	login: (email: string, password: string) => Promise<void>;
	register: (name: string, email: string, password: string) => Promise<void>;
	logout: () => void;
	/** Merges changes into my own profile (after I edit it, or when another of my apps does) */
	updateUser: (changes: Partial<User>) => void;
}

const AuthContext = createContext<AuthValue | null>(null);

export const AuthProvider = ({ children }: { children: ReactNode }) => {
	const queryClient = useQueryClient();
	const [token, setTokenState] = useState<string | null>(getToken());
	const [user, setUser] = useState<User | null>(null);
	const [loading, setLoading] = useState<boolean>(!!getToken());

	const start = useCallback((nextToken: string, nextUser: User) => {
		setToken(nextToken);
		setTokenState(nextToken);
		setUser(nextUser);
	}, []);

	const logout = useCallback(() => {
		setToken(null);
		setTokenState(null);
		setUser(null);
		queryClient.clear();
		e2ee.reset(); // the decrypted texts and the other people's keys do not stay in memory after logout
	}, [queryClient]);

	const updateUser = useCallback((changes: Partial<User>) => setUser((prev) => (prev ? { ...prev, ...changes } : prev)), []);

	// Who am I? (when the app opens with a saved login)
	useEffect(() => {
		if (!getToken()) return;
		api
			.get('/auth/me')
			.then(({ data }) => setUser(data.user))
			.catch(() => logout())
			.finally(() => setLoading(false));
	}, [logout]);

	const value = useMemo<AuthValue>(
		() => ({
			user,
			token,
			loading,
			logout,
			updateUser,
			login: async (email, password) => {
				const { data } = await api.post('/auth/login', { email, password });
				start(data.token, data.user);
			},
			register: async (name, email, password) => {
				const { data } = await api.post('/auth/register', { name, email, password });
				start(data.token, data.user);
			},
		}),
		[user, token, loading, logout, updateUser, start]
	);

	return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
};

export const useAuth = () => {
	const ctx = useContext(AuthContext);
	if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>');
	return ctx;
};
