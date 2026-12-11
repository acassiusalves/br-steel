
'use client';

import * as React from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { homePath } from '@/lib/permissions';
import { safeOAuthReturnPath } from '@/lib/oauth-return-path';
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useToast } from '@/hooks/use-toast';
import { Loader2 } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';

const Logo = () => (
    <svg width="120" height="30" viewBox="0 0 120 30" fill="none" xmlns="http://www.w3.org/2000/svg">
      <text x="0" y="22" fontFamily="Inter, sans-serif" fontSize="24" fontWeight="bold" fill="#534B4B">
        BR
        <tspan fill="#E33324">Steel</tspan>
      </text>
    </svg>
);


function LoginForm() {
  const searchParams = useSearchParams();
  const next = safeOAuthReturnPath(searchParams.get('next'));
  const router = useRouter();
  const { toast } = useToast();
  const { login } = useAuth();
  const [isLoading, setIsLoading] = React.useState(false);
  // Líderes e funcionários da fábrica entram pelo código do crachá, como no iApp.
  // `?modo=cracha` abre direto na aba Crachá: é para onde o quadro manda ao trocar de líder.
  const [mode, setMode] = React.useState<'email' | 'badge'>(searchParams.get('modo') === 'cracha' ? 'badge' : 'email');

  const handleLogin = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setIsLoading(true);

    const formData = new FormData(event.currentTarget);
    const identifier = (mode === 'badge' ? formData.get('badge') : formData.get('email')) as string;
    const password = formData.get('password') as string;

    try {
        // Login via AuthContext - carrega user + permissions de uma vez
        const result = await login(identifier, password, mode);

        if (!result.success) {
            throw new Error(result.error || "Usuário ou senha inválidos.");
        }

        toast({
          title: "Login bem-sucedido!",
          description: "Redirecionando...",
        });

        // Check for password change requirement
        if (result.mustChangePassword) {
            router.push(next ? `/perfil?next=${encodeURIComponent(next)}` : '/perfil');
        } else {
            router.push(next || homePath(result.role, result.permissions, result.inactivePages));
        }

    } catch (error: any) {
        toast({
            variant: "destructive",
            title: "Erro no Login",
            description: error.message || "Não foi possível conectar ao sistema.",
        });
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="flex items-center justify-center min-h-screen bg-gray-100 dark:bg-gray-900">
       <Card className="w-full max-w-sm">
        <form onSubmit={handleLogin}>
          <CardHeader className="text-center">
            <div className="flex justify-center mb-4">
                <Logo />
            </div>
            <CardTitle className="text-2xl">Login</CardTitle>
            <CardDescription>
              {mode === 'badge'
                ? 'Digite o código do seu crachá e a senha. No primeiro acesso, use o PIN que o administrador entregou.'
                : 'Digite seu e-mail e senha para acessar o painel.'}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid grid-cols-2 gap-1 rounded-lg border bg-muted p-1" role="tablist" aria-label="Forma de entrar">
              {(['email', 'badge'] as const).map(option => (
                <button key={option} type="button" role="tab" aria-selected={mode === option} onClick={() => setMode(option)}
                  className={`rounded-md px-3 py-1.5 text-sm font-medium transition ${mode === option ? 'bg-white text-foreground shadow-sm ring-1 ring-black/5' : 'text-muted-foreground hover:bg-white/50 hover:text-foreground'}`}>
                  {option === 'email' ? 'E-mail' : 'Crachá'}
                </button>
              ))}
            </div>
            {mode === 'badge' ? (
              <div className="space-y-2">
                <Label htmlFor="badge">Código do crachá</Label>
                <Input id="badge" name="badge" inputMode="numeric" autoComplete="username" placeholder="Bipe ou digite o crachá" maxLength={40} required />
              </div>
            ) : (
              <div className="space-y-2">
                <Label htmlFor="email">E-mail</Label>
                <Input 
                  id="email" 
                  name="email"
                  type="email" 
                  placeholder="seu@email.com" 
                  required 
                />
              </div>
            )}
            <div className="space-y-2">
              <Label htmlFor="password">Senha</Label>
              <Input 
                id="password" 
                name="password"
                type="password" 
                required 
              />
            </div>
          </CardContent>
          <CardFooter>
            <Button className="w-full" type="submit" disabled={isLoading}>
              {isLoading ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
              {isLoading ? 'Entrando...' : 'Entrar'}
            </Button>
          </CardFooter>
        </form>
      </Card>
    </div>
  );
}

export default function LoginPage() {
  return <React.Suspense fallback={<div className="p-4">Carregando login…</div>}><LoginForm /></React.Suspense>;
}
