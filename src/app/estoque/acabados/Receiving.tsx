import { useState } from 'react';
import { Button } from '@/components/ui-v2/button';
import { outstanding, onHand, type Command } from '@/lib/finished/model';
import { Destination, Field, ProductPicker, field, val, type Props } from './controls';

export function Register({ data, sku, select, save }: Props) {
  const [code, setCode] = useState(sku);
  const old = data.products.find((p) => p.sku === code);
  const item = data.catalog.find((p) => p.sku === code);
  const semi = item?.classification === 'semi' || !!old?.semiAccount;
  return (
    <form
      className="space-y-5"
      onSubmit={async (e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        const ok = await save({
          action: 'configure',
          sku: code,
          name: val(f, 'name'),
          group: val(f, 'group') || undefined,
          gtin: val(f, 'gtin') || undefined,
          blingId: Number(f.get('id')) || undefined,
          owner: f.get('owner') === 'local' ? 'local' : 'bling',
          deposit: Number(f.get('deposit')),
          kind: f.get('kind') === 'virtual' ? 'virtual' : 'final',
          confirmed: true,
        });
        if (ok) select(code);
      }}
    >
      <h3 className="font-semibold">{semi ? 'Configurar semiacabado' : 'Identificar produto final'}</h3>
      <p className="text-sm text-muted-foreground">
        Use o código exato do cadastro. A configuração é interna e não publica produtos no ERP. Para alterar o
        depósito ou a fonte, use Transferência.
      </p>
      <label className="grid gap-1 text-sm">
        SKU
        <input className={field} list="skus" value={code} onChange={(e) => setCode(e.target.value)} required />
      </label>
      <datalist id="skus">
        {[...new Set([...data.products, ...data.catalog.filter((p) => p.classification !== 'supply')].map((p) => p.sku))].map((s) => (
          <option key={s} value={s} />
        ))}
      </datalist>
      <div key={code} className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <Field label="Nome" name="name" initial={old?.name ?? item?.name} />
        <Field
          label={semi ? 'ID Bling do semiacabado' : 'ID Bling • obrigatório para espelhar'}
          type="number"
          name="id"
          initial={old?.blingId ?? item?.id}
          required={semi}
        />
        <Field label="GTIN opcional" name="gtin" initial={old?.gtin ?? item?.gtin} required={false} />
        <Field label="Grupo de variação opcional" name="group" initial={old?.group} required={false} />
        <Destination owner={old?.owner} deposit={old?.deposit} />
        <label className="grid gap-1 text-sm">
          Formato
          <select className={field} name="kind" defaultValue={old?.kind}>
            <option value="final">{semi ? 'Semiacabado físico' : 'Acabado ou kit físico'}</option>
            {!semi && <option value="virtual">Kit virtual do Bling</option>}
          </select>
        </label>
      </div>
      <label className="block text-sm">
        <input type="checkbox" required /> Confirmei o formato e a identificação. {semi ? 'O semiacabado será usado na produção e ficará fora do picking de vendas.' : 'Insumos ficam fora deste cadastro.'}
      </label>
      {item?.classification === 'supply' && <p role="alert">Este SKU é um insumo. Revise a classificação em Produtos.</p>}
      <Button disabled={item?.conflict || item?.classification === 'supply'}>{old ? 'Atualizar cadastro' : 'Salvar produto'}</Button>
      {item?.conflict && <p>Há mais de um cadastro com este código no Bling.</p>}
    </form>
  );
}
type Origin = Extract<Command, { action: 'receive' }>['origin'];
export function Receiving(props: Props) {
  const { data, sku, select, save } = props;
  const [origin, setOrigin] = useState<Origin>(data.canReceive ? 'production' : 'external');
  const [count, setCount] = useState('');
  const [op, setOp] = useState('');
  const pending = data.ops.filter(
    (o) =>
      !o.open && outstanding(data.lots, o) > 0 && data.products.some((p) => p.sku === o.sku && p.kind === 'final'),
  );
  const p = data.products.find((p) => p.sku === sku);
  const choice = pending.find((o) => o.id === op && o.sku === sku);
  const amount = onHand(data.lots, sku);
  const balance = data.balances.find((b) => b.sku === sku)?.balance;
  return (
    <div className="space-y-5">
      <h3 className="font-semibold">Receber acabados e semiacabados</h3>
      <div className="flex flex-wrap gap-2">
        {(
          [
            ['production', 'OPs concluídas'],
            ['external', 'Entrada externa'],
            ['opening', 'Abertura de saldo'],
          ] as const
        ).map(
          ([k, label]) =>
            (k === 'production' ? data.canReceive : data.admin) && (
              <Button key={k} variant={origin === k ? 'default' : 'outline'} onClick={() => setOrigin(k)}>
                {label}
              </Button>
            ),
        )}
      </div>
      {origin === 'production' ? (
        <label className="grid gap-2 text-sm">
          Ordens com saldo a receber ({pending.length})
          <select
            className={field}
            value={choice?.id ?? ''}
            onChange={(e) => {
              setOp(e.target.value);
              select(pending.find((x) => x.id === e.target.value)?.sku ?? '');
            }}
          >
            <option value="">Escolha uma OP com controle de lotes</option>
            {pending.map((o) => (
              <option key={o.id} value={o.id}>
                OP {o.number} · {o.sku} · {outstanding(data.lots, o)} de {o.quantity} restantes · {o.losses ?? 0}{' '}
                perdas
              </option>
            ))}
          </select>
        </label>
      ) : (
        <ProductPicker {...props} />
      )}
      {p && (origin !== 'production' || choice) && (
        <form
          key={[sku, origin, op, data.version].join()}
          className="space-y-4"
          onSubmit={async (e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            await save({
              action: 'receive',
              sku,
              document: val(f, 'document'),
              origin,
              op: origin === 'production' ? op : undefined,
              physical: origin === 'opening' ? Number(f.get('physical')) : undefined,
              quantity: Number(f.get('quantity')),
              cost: Number(f.get('cost')) || undefined,
              serial: val(f, 'serial') || undefined,
            });
          }}
        >
          <div className="rounded-lg bg-muted p-4 text-sm">
            {p.name} · {p.owner === 'bling' ? 'Bling' : 'Local'} · Depósito {p.deposit} · {amount} em lotes ativos
            {balance && ' · Físico no depósito ' + (balance.physical ?? '—')}
            <p className="mt-1">
              {origin === 'opening'
                ? 'Confira o corte e os pedidos em trânsito. Registre só a diferença entre a contagem total e os lotes existentes. Nenhuma entrada será enviada ao Bling.'
                : p.owner === 'bling'
                  ? 'O lote ficará pendente até a confirmação do lançamento no Bling.'
                  : 'A confirmação ativa o lote e soma as unidades ao saldo local.'}
            </p>
          </div>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {origin === 'opening' && (
              <label className="grid gap-1 text-sm">
                Contagem física total
                <input
                  className={field}
                  required
                  type="number"
                  name="physical"
                  min={1}
                  value={count}
                  onChange={(e) => setCount(e.target.value)}
                />
                {count && <span>Sem cobertura de lote · {Number(count) - amount} un.</span>}
              </label>
            )}
            <Field
              name="quantity"
              type="number"
              label="Quantidade recebida"
              initial={choice ? outstanding(data.lots, choice) : undefined}
              max={choice ? outstanding(data.lots, choice) : undefined}
            />
            <Field
              name="document"
              label={origin === 'opening' ? 'Referência do corte' : 'Documento ou referência única da parcela'}
            />
            {data.admin && (
              <Field
                name="cost"
                label="Custo unitário em R$ • opcional"
                type="number"
                step={0.01}
                min={0.01}
                required={false}
                placeholder={origin === 'production' ? 'Automático quando a OP tem custo' : 'Referência do Bling se disponível'}
              />
            )}
            <Field name="serial" label="Serial • somente peça única" required={false} />
          </div>
          <Button>Confirmar recebimento</Button>
        </form>
      )}
    </div>
  );
}
export function Transfer(props: Props) {
  const { data, sku, save } = props;
  const p = data.products.find((p) => p.sku === sku);
  return (
    <form
      key={sku + '-' + data.version}
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget),
          document = val(f, 'document');
        if (!p?.transit)
          void save({
            action: 'startTransfer',
            sku,
            deposit: Number(f.get('deposit')),
            owner: f.get('owner') === 'local' ? 'local' : 'bling',
            document,
          });
        else if ((e.nativeEvent as SubmitEvent).submitter?.id === 'cancel')
          void save({ action: 'cancelTransfer', sku, document });
        else void save({ action: 'transfer', sku, ...p.transit, confirmed: true, document });
      }}
    >
      <h3 className="font-semibold">Transferir saldo integral</h3>
      <ProductPicker {...props} />
      {p && (
        <>
          <p className="text-sm">
            Origem {p.owner} · Depósito {p.deposit} · {onHand(data.lots, sku)} unidades. Nenhum ajuste será enviado ao
            Bling por esta tela.
          </p>
          {p.transit ? (
            <>
              <p>
                Em trânsito para {p.transit.owner} · Depósito {p.transit.deposit}. Confirme apenas após a chegada e a
                conciliação dos saldos. Cancele a reserva somente após recompor a origem.
              </p>
              <Field name="document" label="Comprovante de recebimento ou de cancelamento" />
              <label className="block text-sm">
                <input type="checkbox" required /> Validei a origem, o destino e a baixa das vendas em uma única
                fonte.
              </label>
              <div className="flex gap-2">
                <Button>Confirmar transferência</Button>
                <Button id="cancel" variant="outline">
                  Cancelar reserva
                </Button>
              </div>
            </>
          ) : (
            <>
              <p className="text-sm">
                A reserva bloqueia o picking e os ajustes até a confirmação ou o cancelamento.
              </p>
              <div className="grid gap-4 sm:grid-cols-3">
                <Destination />
                <Field name="document" label="Referência da reserva" />
              </div>
              <Button>Reservar para transferência</Button>
            </>
          )}
        </>
      )}
    </form>
  );
}
