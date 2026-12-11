
'use client';

import * as React from 'react';
import DashboardLayout from '@/components/dashboard-layout';
import { Card, CardContent, CardHeader, CardTitle, CardDescription, CardFooter } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Loader2, AlertCircle } from 'lucide-react';
import { useToast } from '@/hooks/use-toast';
import { Alert, AlertTitle, AlertDescription } from '@/components/ui/alert';
import { useAuth } from '@/contexts/AuthContext';
import { useRouter, useSearchParams } from 'next/navigation';
import { safeOAuthReturnPath } from '@/lib/oauth-return-path';
import { PRODUCTION_ROLE, homePath } from '@/lib/permissions';
import { McpConnectionCard } from '@/components/mcp-connection-card';

export default function PerfilPageClient() {
    // Usa dados do AuthContext - sem fetch adicional
    const { user, updateUser, refreshPermissions, permissions, inactivePages } = useAuth();
    const router = useRouter();
    const next = safeOAuthReturnPath(useSearchParams().get('next'));
    const [isSaving, setIsSaving] = React.useState(false);
    const [mustChangePassword, setMustChangePassword] = React.useState(user?.mustChangePassword || false);
    const { toast } = useToast();

    React.useEffect(() => {
        setMustChangePassword(!!user?.mustChangePassword);
    }, [user?.mustChangePassword]);

    const handleProfileUpdate = async (event: React.FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        if (!user || !user.id || user.id === 'local') return;

        setIsSaving(true);
        const formData = new FormData(event.currentTarget);
        const newName = formData.get('name') as string;
        const currentPassword = formData.get('current-password') as string;
        const newPassword = formData.get('new-password') as string;
        const confirmPassword = formData.get('confirm-password') as string;

        if (newPassword && newPassword !== confirmPassword) {
            toast({ variant: 'destructive', title: 'Erro', description: 'As novas senhas não coincidem.' });
            setIsSaving(false);
            return;
        }

        try {
            const response = await fetch('/api/auth/profile', {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    name: newName,
                    currentPassword,
                    newPassword,
                }),
            });
            const data = await response.json().catch(() => ({}));
            if (!response.ok || !data?.ok) {
                throw new Error(data?.error || 'Não foi possível salvar as alterações.');
            }

            // Atualiza o contexto global
            updateUser(data.user || { name: newName, mustChangePassword: false });
            setMustChangePassword(!!data.user?.mustChangePassword);
            if (newPassword) {
                await refreshPermissions();
                if (next) router.replace(next);
                // O líder da fábrica segue direto para o quadro de OPs, a única tela dele.
                else if (data.user?.role === PRODUCTION_ROLE) router.replace(homePath(PRODUCTION_ROLE, permissions, inactivePages));
            }


            toast({
                title: "Perfil Atualizado!",
                description: "Suas informações foram salvas com sucesso."
            });
        } catch (error: any) {
             toast({ variant: 'destructive', title: 'Erro', description: error?.message || 'Não foi possível salvar as alterações.' });
        } finally {
            setIsSaving(false);
        }
    };

    return (
        <DashboardLayout>
            <div className="flex-1 space-y-8 p-4 pt-6 md:p-8">
                <div>
                    <h2 className="text-3xl font-bold tracking-tight">Meu Perfil</h2>
                    <p className="text-muted-foreground">
                        Gerencie suas informações pessoais e configurações de conta.
                    </p>
                </div>

                {mustChangePassword && (
                    <Alert variant="destructive">
                        <AlertCircle className="h-4 w-4" />
                        <AlertTitle>Ação Necessária</AlertTitle>
                        <AlertDescription>
                            Este é seu primeiro acesso. Por favor, cadastre uma nova senha para continuar.
                        </AlertDescription>
                    </Alert>
                )}
                 <form onSubmit={handleProfileUpdate}>
                    <Card>
                        <CardHeader>
                            <CardTitle>Informações Pessoais</CardTitle>
                            <CardDescription>
                                Seu e-mail e função não podem ser alterados nesta tela.
                            </CardDescription>
                        </CardHeader>
                        <CardContent className="space-y-6">
                            <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
                                <div className="space-y-2">
                                    <Label htmlFor="name">Nome</Label>
                                    <Input id="name" name="name" maxLength={120} defaultValue={user?.name} required readOnly={!!user?.badge}
                                        aria-describedby={user?.badge ? 'name-hint' : undefined} />
                                    {user?.badge && <p id="name-hint" className="text-xs text-muted-foreground">O nome vem do cadastro de funcionários. Para corrigir, fale com o administrador.</p>}
                                </div>
                                <div className="space-y-2">
                                    <Label htmlFor="email">{user?.badge ? 'Crachá' : 'E-mail'}</Label>
                                    <Input id="email" type={user?.badge ? 'text' : 'email'} defaultValue={user?.badge ?? user?.email} disabled />
                                </div>
                                    <div className="space-y-2">
                                    <Label htmlFor="role">Função</Label>
                                    <Input id="role" defaultValue={user?.role} disabled />
                                </div>
                            </div>
                        </CardContent>
                    </Card>

                    <Card className="mt-8">
                        <CardHeader>
                            <CardTitle>Alterar Senha</CardTitle>
                            <CardDescription>
                               {user?.badge
                                 ? 'Use uma senha individual com pelo menos 6 caracteres, diferente do PIN de primeiro acesso.'
                                 : 'Use uma senha individual com pelo menos 12 caracteres.'}
                            </CardDescription>
                        </CardHeader>
                        <CardContent className="space-y-4">
                             {!mustChangePassword && (
                                <div className="space-y-2">
                                    <Label htmlFor="current-password">Senha Atual</Label>
                                    <Input id="current-password" name="current-password" type="password" autoComplete="current-password" maxLength={1024} />
                                </div>
                             )}
                             <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
                                <div className="space-y-2">
                                    <Label htmlFor="new-password">Nova Senha</Label>
                                    <Input id="new-password" name="new-password" type="password" autoComplete="new-password" minLength={user?.badge ? 6 : 12} maxLength={1024} required={mustChangePassword} />
                                </div>
                                <div className="space-y-2">
                                    <Label htmlFor="confirm-password">Confirmar Nova Senha</Label>
                                    <Input id="confirm-password" name="confirm-password" type="password" autoComplete="new-password" minLength={user?.badge ? 6 : 12} maxLength={1024} required={mustChangePassword} />
                                </div>
                            </div>
                        </CardContent>
                        <CardFooter className="border-t px-6 py-4">
                            <Button type="submit" disabled={isSaving}>
                                {isSaving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                                Salvar Alterações
                            </Button>
                        </CardFooter>
                    </Card>
                </form>

                {/* Outside the form on purpose: revoking must not submit the profile. */}
                <McpConnectionCard />
            </div>
        </DashboardLayout>
    );
}
