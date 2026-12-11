import { describe, expect, it } from 'vitest';
import { homePath, pagePermissions } from '@/lib/permissions';

// Tabela em que só o administrador abre as páginas: nenhum outro papel tem para onde ir.
const soAdmin = Object.fromEntries(Object.keys(pagePermissions).map(page => [page, ['Administrador']]));

describe('tela inicial depois do login (chamados nº 3 e 4)', () => {
  it('leva cada papel à tela preferida quando ele a abre', () => {
    expect(homePath('Operador')).toBe('/producao/quadro');
    expect(homePath('Produção')).toBe('/producao/quadro');
    expect(homePath('Administrador')).toBe('/vendas?tab=dashboard');
    expect(homePath('Vendedor')).toBe('/vendas?tab=dashboard');
  });
  it('sem o quadro, o Operador vai para a primeira página que abre, na ordem da tabela', () => {
    const semQuadro = { ...pagePermissions, '/producao/quadro': ['Administrador', 'Produção'] };
    expect(homePath('Operador', semQuadro)).toBe('/producao');
  });
  it('a página preferida desativada também leva à primeira que o papel abre', () => {
    expect(homePath('Vendedor', pagePermissions, ['/vendas'])).toBe('/produtos');
    expect(homePath('Administrador', pagePermissions, ['/vendas'])).toBe('/producao');
    expect(homePath('Operador', pagePermissions, ['/producao/quadro'])).toBe('/producao');
  });
  it('a Produção usa a tabela do código, e não a das configurações', () => {
    expect(homePath('Produção', soAdmin)).toBe('/producao/quadro');
  });
  it('papel sem nenhuma página vai para o perfil', () => {
    expect(homePath('Vendedor', soAdmin)).toBe('/perfil');
    expect(homePath(undefined)).toBe('/perfil');
  });
});
