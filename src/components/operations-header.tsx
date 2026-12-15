import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  ChevronDown,
  ClipboardList,
  LayoutDashboard,
  LogOut,
  Menu,
  MessageSquareWarning,
  MoreHorizontal,
  PackageCheck,
  PackagePlus,
  Tags,
  User,
  Warehouse,
  type LucideIcon,
} from 'lucide-react';
import { Button } from './ui/button';
import {
  DropdownMenu as MenuRoot,
  DropdownMenuTrigger as Trigger,
  DropdownMenuContent as Content,
  DropdownMenuItem as Item,
  DropdownMenuSeparator as Separator,
  DropdownMenuSub as Sub,
  DropdownMenuSubContent as Children,
  DropdownMenuSubTrigger as SubTrigger,
} from './ui/dropdown-menu';

type Entry = { href: string; label: string; icon: LucideIcon; subItems?: Entry[] };
function Links({ items }: { items: Entry[] }) {
  const path = usePathname();
  return items.map(({ icon: Icon, label, href, subItems }) =>
    subItems ? (
      <Sub key={href}>
        <SubTrigger className="gap-2">
          <Icon size={16} />
          {label}
        </SubTrigger>
        <Children className="min-w-48">
          <Links items={subItems} />
        </Children>
      </Sub>
    ) : (
      <Item asChild key={href}>
        <Link
          href={href}
          aria-current={path === href ? 'page' : undefined}
          className="gap-2 cursor-pointer aria-[current=page]:text-primary"
        >
          <Icon size={16} />
          {label}
        </Link>
      </Item>
    ),
  );
}
export function OperationsHeader({
  items,
  manage,
  name,
  report,
  logout,
  home,
}: {
  items: Entry[];
  manage: boolean;
  name: string;
  report: boolean;
  logout: () => void;
  home: string;
}) {
  const stock = items.find((i) => i.href === '/estoque'),
    products = items.find((i) => i.href === '/produtos'),
    sales = items.find((i) => i.href === '/vendas');
  const more = items.filter((i) => i !== stock && i !== products && i !== sales);
  const operation: Entry[] = [];
  if (stock && manage) {
    if (sales?.subItems?.some((i) => i.href.startsWith('/vendas?')))
      operation.push({ href: '/picking', label: 'Picking', icon: PackageCheck });
    operation.push({ href: '/etiquetas', label: 'Etiquetas', icon: Tags });
  }
  const groups: Entry[] = [];
  if (sales || operation.length)
    groups.push({
      href: '/vendas',
      label: 'Vendas',
      icon: LayoutDashboard,
      subItems: [
        ...(sales ? [{ ...sales, label: 'Análise' }] : []),
        ...(operation.length
          ? [{ href: 'operation', label: 'Operação', icon: PackageCheck, subItems: operation }]
          : []),
      ],
    });
  if (products || stock)
    groups.push({
      href: 'register',
      label: 'Cadastro',
      icon: PackagePlus,
      subItems: [
        ...(products ? [products] : []),
        ...(stock ? [{ href: '/estoque?area=Depósitos', label: 'Depósitos', icon: Warehouse }] : []),
      ],
    });
  if (stock)
    groups.push({
      ...stock,
      subItems: [
        { ...stock, label: 'Gerenciar Estoque' },
        { href: '/estoque/lotes', label: 'Lotes', icon: ClipboardList },
        ...operation,
      ],
    });
  if (more.length) groups.push({ href: 'more', label: 'Mais', icon: MoreHorizontal, subItems: more });
  return (
    <header className="sticky top-0 z-40 border-b bg-card shadow-sm">
      <div className="flex h-16 items-center gap-4 px-4 sm:px-6">
        <MenuRoot>
          <Trigger asChild>
            <Button variant="ghost" size="icon" className="md:hidden" aria-label="Navegação">
              <Menu />
            </Button>
          </Trigger>
          <Content align="start" className="w-52 max-h-[80dvh] overflow-y-auto md:hidden">
            {groups.map((g) => (
              <div key={g.href}>
                <div className="px-2 py-1 text-xs text-muted-foreground">{g.label}</div>
                <Links
                  items={
                    g.href === '/vendas'
                      ? g.subItems!.flatMap((i) => (i.href === 'operation' ? i.subItems! : i))
                      : g.subItems!.filter((item) => !operation.includes(item))
                  }
                />
              </div>
            ))}
          </Content>
        </MenuRoot>
        <Link href={home} className="text-xl font-bold tracking-tight text-primary">
          BR <span className="text-orange-500">Steel</span>
        </Link>
        <nav className="hidden md:flex items-center gap-1">
          {groups.map(({ href, label, icon: Icon, subItems }) => (
            <MenuRoot key={href}>
              <Trigger asChild>
                <Button variant="ghost" size="sm" className="data-[state=open]:bg-muted">
                  <Icon />
                  {label}
                  <ChevronDown className="opacity-60" />
                </Button>
              </Trigger>
              <Content align="start" className="min-w-52">
                <Links items={subItems!} />
              </Content>
            </MenuRoot>
          ))}
        </nav>
        <MenuRoot>
          <Trigger asChild>
            <Button className="ml-auto rounded-full h-9 w-9" aria-label="Abrir menu da conta">
              {name.charAt(0).toUpperCase()}
            </Button>
          </Trigger>
          <Content align="end" className="min-w-48">
            <div className="p-2 text-sm font-medium">{name}</div>
            <Separator />
            <Links
              items={[
                { href: '/perfil', label: 'Meu Perfil', icon: User },
                ...(report
                  ? [{ href: '/meus-reportes', label: 'Meus reportes', icon: MessageSquareWarning }]
                  : []),
              ]}
            />
            <Separator />
            <Item onSelect={logout}>
              <LogOut size={16} className="mr-2" />
              Sair
            </Item>
          </Content>
        </MenuRoot>
      </div>
    </header>
  );
}
