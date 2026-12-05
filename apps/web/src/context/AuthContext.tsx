import {
  createContext,
  useContext,
  useEffect,
  type ReactNode,
} from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { LoginInput, RegisterInput, User } from '@pulseboard/shared';
import { api, ApiError } from '../lib/api';

interface AuthValue {
  user: User | null;
  loading: boolean;
  login: (input: LoginInput) => Promise<void>;
  register: (input: RegisterInput) => Promise<void>;
  logout: () => Promise<void>;
  updateUser: (user: User) => void;
}

const AuthContext = createContext<AuthValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();

  const meQuery = useQuery({
    queryKey: ['me'],
    queryFn: async (): Promise<User | null> => {
      try {
        return await api.me();
      } catch (error) {
        if (error instanceof ApiError && error.status === 401) return null;
        throw error;
      }
    },
    retry: false,
    staleTime: 30_000,
  });

  useEffect(() => {
    const onUnauthorized = () => {
      queryClient.setQueryData(['me'], null);
    };
    window.addEventListener('pb:unauthorized', onUnauthorized);
    return () => window.removeEventListener('pb:unauthorized', onUnauthorized);
  }, [queryClient]);

  const login = async (input: LoginInput) => {
    const user = await api.login(input);
    queryClient.setQueryData(['me'], user);
    await queryClient.invalidateQueries({ queryKey: ['boards'] });
    await queryClient.invalidateQueries({ queryKey: ['workspaces'] });
  };

  const register = async (input: RegisterInput) => {
    const user = await api.register(input);
    queryClient.setQueryData(['me'], user);
    await queryClient.invalidateQueries({ queryKey: ['boards'] });
    await queryClient.invalidateQueries({ queryKey: ['workspaces'] });
  };

  const logout = async () => {
    try {
      await api.logout();
    } finally {
      queryClient.setQueryData(['me'], null);
      queryClient.removeQueries({ predicate: (query) => query.queryKey[0] !== 'me' });
    }
  };

  return (
    <AuthContext.Provider
      value={{
        user: meQuery.data ?? null,
        loading: meQuery.isPending,
        login,
        register,
        logout,
        updateUser: (user: User) => queryClient.setQueryData(['me'], user),
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
