import 'server-only';
import { z } from 'zod';
import { materialError } from '@/lib/pcp/sheet-materials';
import type { AccessContext } from '@/server/access/types';
import type { EngineeringRepository } from '@/server/persistence/pcp-engineering-contract';
import { engineeringRepository } from '@/server/persistence/pcp-engineering';
import type { WriteActor } from '@/server/persistence/write-audit';
import { badgeUserId, firestoreBadgeAccounts, normalizeBadge, type BadgeAccounts } from '@/server/access/badges';
import { AccessError } from '@/server/access/errors';
import { dateSchema, requireOperation, OperationError } from './common';

export const ENGINEERING_PAGE = '/producao/engenharia';
/** Funções que agem no Kanban de OPs pelo funcionário vinculado. */
const KANBAN_ROLES = ['Administrador', 'Operador', 'Produção'];

const uuid = z.string().uuid();
const name = z.string().trim().min(1).max(200);
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Horário inválido.');
const idInput = uuid.nullable().optional().transform(v => v ?? null);

const lineSchema = z.object({
  name, monthlyCapacity: z.number().int().min(0).max(1_000_000), active: z.boolean(),
  phases: z.array(z.object({ id: uuid.optional(), name, asksBadge: z.boolean().optional() }).strict()).min(1).max(50)
    .refine(list => new Set(list.map(p => p.name.toLowerCase())).size === list.length, 'Fases com nomes repetidos.'),
}).strict();
const hourlyRate = z.number().finite().min(0).max(999999.9999).refine(v => Number(v.toFixed(4)) === v);
const operationSchema = z.object({
  hourlyRates: z.object({ labor: hourlyRate, energy: hourlyRate, overhead: hourlyRate }).strict().nullable().optional(),
  code: z.string().trim().min(1).max(50), name, phaseId: uuid, position: z.number().int().min(0).max(1000),
  predecessorId: uuid.nullable(), location: z.enum(['interno', 'externo']),
  classification: z.string().trim().min(1).max(100).nullable(), defaultWorkerId: uuid.nullable(), active: z.boolean(),
}).strict();
const operationIds = z.array(uuid).max(200).transform(list => [...new Set(list)]);
const teamSchema = z.object({
  name, status: z.enum(['aberto', 'inativo', 'fechado']), shift: z.enum(['manha', 'tarde', 'noite', 'integral']),
  leaderId: uuid.nullable(), operationIds,
  members: z.array(z.object({ workerId: uuid, leaderId: uuid.nullable() }).strict()).max(200),
}).strict();
/** O crachá é gravado já normalizado (maiúsculas, sem espaços), igual ao que o login e a bipagem usam. */
const badgeSchema = z.string().max(60).transform((value, ctx) => {
  const badge = normalizeBadge(value);
  if (!badge) { ctx.addIssue({ code: 'custom', message: 'Crachá inválido: use só letras, números e hífen, até 40 caracteres.' }); return z.NEVER; }
  return badge;
});
const workerSchema = z.object({
  name, badge: badgeSchema, kind: z.string().trim().min(1).max(100), active: z.boolean(),
  // Ausente mantém o vínculo atual; null desvincula.
  userId: z.string().trim().min(1).max(200).nullable().optional(), operationIds,
}).strict();
const periodsSchema = z.array(z.object({ weekday: z.number().int().min(0).max(6), startsAt: time, endsAt: time }).strict()).max(70);
const holidaySchema = z.object({ day: dateSchema, name }).strict();
const lossReasonSchema = z.object({ name, active: z.boolean() }).strict();
const quantity = z.number().finite().positive().max(1_000_000);
const sheetSchema = z.object({
  lossPercent: z.number().finite().min(0).lt(100).optional(),
  revision: z.string().regex(/^\d+$/).max(25).optional(),
  materials: z.array(z.object({
    plannedCost: z.number().finite().positive().max(100000000).refine(n => Number(n.toFixed(8)) === n).optional(),
    ref: z.string().min(1).max(500), sku: z.string().trim().min(1).max(200),
    name: z.string().trim().max(500), unit: z.string().trim().min(1).max(20),
    quantity, operationId: uuid.nullable(),
  }).strict()).max(200).optional(),
  code: z.string().trim().min(1).max(50), sku: z.string().trim().min(1).max(100), name: z.string().trim().min(1).max(300),
  status: z.enum(['aberto', 'aberto_avulso', 'bloqueado', 'suspenso', 'versao_revisada', 'fechado', 'amostra']),
  baseQuantity: quantity, lineId: uuid.nullable(),
  steps: z.array(z.object({ operationId: uuid, predecessorOperationId: uuid.nullable(),
    plannedMinutes: z.number().finite().min(0).max(1_000_000).nullable(), notes: z.string().trim().max(2000).nullable() }).strict()).min(1).max(50),
  components: z.array(z.object({ componentSku: z.string().trim().min(1).max(100), componentName: z.string().trim().max(300).nullable(),
    quantity, operationId: uuid.nullable() }).strict()).max(200),
}).strict();

const writeActor = (context: AccessContext): WriteActor => ({
  userId: context.actor.userId, source: context.actor.source, clientId: context.actor.clientId ?? null, idempotencyKey: null,
});

/**
 * Cadastros de engenharia do PCP. Leitura para quem acessa a produção; gravação só para Administrador,
 * porque estes cadastros definem as regras que valem para todos no Kanban.
 */
export function createEngineeringOperations(repository: EngineeringRepository, accounts: BadgeAccounts = firestoreBadgeAccounts) {
  const write = (ctx: AccessContext) => {
    requireOperation(ctx, 'producao:write', ENGINEERING_PAGE);
    if (ctx.actor.role !== 'Administrador') throw new OperationError('FORBIDDEN', 'Só administradores alteram os cadastros de engenharia.', 403);
    return writeActor(ctx);
  };
  const checkLinkable = async (userId: string, badge: string) => {
    const account = await accounts.describe(userId);
    if (!account) throw new OperationError('LOGIN_NOT_FOUND', 'Login não encontrado. Recarregue a página e escolha de novo.', 404);
    if (!account.active) throw new OperationError('LOGIN_INACTIVE', 'Este login está desativado. Reative em Configurações antes de vincular.', 409);
    if (!KANBAN_ROLES.includes(account.role)) throw new OperationError('LOGIN_ROLE', `Um login com a função ${account.role || 'sem função'} não age no Kanban de OPs.`, 409);
    if (account.badge && account.badge !== badge) {
      throw new OperationError('LOGIN_OTHER_BADGE', `Este login é do crachá ${account.badge} e só pode ser vinculado ao funcionário com esse crachá.`, 409);
    }
  };
  const findWorker = async (id: string) => {
    const worker = (await repository.read()).data.workers.find(w => w.id === id);
    if (!worker) throw new OperationError('NOT_FOUND', 'Funcionário não encontrado.', 404);
    return worker;
  };
  return {
    async readEngineering(ctx: AccessContext) {
      requireOperation(ctx, 'producao:read', ENGINEERING_PAGE);
      const response = await repository.read();
      if (ctx.actor.role === 'Administrador') return response;
      return { ...response, data: { ...response.data, operations: response.data.operations.map(operation => ({
        ...operation, hourlyRates: undefined,
      })) } };
    },
    async saveLine(ctx: AccessContext, id: unknown, input: unknown) {
      const actor = write(ctx); return repository.saveLine(idInput.parse(id), lineSchema.parse(input), actor);
    },
    async saveOperation(ctx: AccessContext, id: unknown, input: unknown) {
      const actor = write(ctx); return repository.saveOperation(idInput.parse(id), operationSchema.parse(input), actor);
    },
    async saveTeam(ctx: AccessContext, id: unknown, input: unknown) {
      const actor = write(ctx); return repository.saveTeam(idInput.parse(id), teamSchema.parse(input), actor);
    },
    async saveWorker(ctx: AccessContext, id: unknown, input: unknown) {
      const actor = write(ctx);
      const workerId = idInput.parse(id), data = workerSchema.parse(input);
      const current = workerId ? await findWorker(workerId) : null;
      // Vínculo escolhido à mão: só um login que existe, pode agir no Kanban e, se for de crachá, é deste crachá.
      if (typeof data.userId === 'string' && data.userId !== current?.userId) await checkLinkable(data.userId, data.badge);
      if (!workerId || !current) return repository.saveWorker(workerId, data, actor);
      const oldBadge = normalizeBadge(current.badge);
      const badgeLogin = current.userId && oldBadge && current.userId === badgeUserId(oldBadge) ? current.userId : null;
      const unlinks = data.userId !== undefined && data.userId !== current.userId;
      // O login do crachá é a conta cracha-<código>: trocar o código aqui deixaria o login preso ao antigo.
      if (badgeLogin && data.badge !== oldBadge) {
        throw new OperationError('BADGE_LOCKED', `Este funcionário entra no sistema pelo crachá ${oldBadge}. Use "Trocar crachá" na lista de funcionários: o login vai junto, com a mesma senha.`, 409);
      }
      const saved = await repository.saveWorker(workerId, data, actor);
      // Funcionário inativado ou desvinculado não pode continuar entrando pelo crachá.
      if (badgeLogin && (unlinks || (current.active && !data.active))) {
        try { await accounts.deactivate(badgeLogin, ctx.actor.userId); }
        catch {
          throw new OperationError('LOGIN_STILL_ACTIVE', 'O funcionário foi salvo, mas o login pelo crachá continua ativo. Desative o acesso em Configurações.', 502);
        }
      } else if (badgeLogin && data.name !== current.name) {
        // O nome do login acompanha o cadastro; se falhar, o cadastro já está salvo e o nome se acerta na próxima edição.
        await accounts.rename(badgeLogin, data.name, ctx.actor.userId).catch(() => false);
      }
      return saved;
    },
    async replaceWorkPeriods(ctx: AccessContext, input: unknown) {
      const actor = write(ctx); return repository.replaceWorkPeriods(periodsSchema.parse(input), actor);
    },
    async saveHoliday(ctx: AccessContext, input: unknown) {
      const actor = write(ctx); return repository.saveHoliday(holidaySchema.parse(input), actor);
    },
    async deleteHoliday(ctx: AccessContext, day: unknown) {
      const actor = write(ctx); return repository.deleteHoliday(dateSchema.parse(day), actor);
    },
    async listSheets(ctx: AccessContext) {
      requireOperation(ctx, 'producao:read', ENGINEERING_PAGE);
      return repository.listSheets();
    },
    async getSheet(ctx: AccessContext, id: unknown) {
      requireOperation(ctx, 'producao:read', ENGINEERING_PAGE);
      const response = await repository.getSheet(uuid.parse(id));
      if (ctx.actor.role === 'Administrador') return response;
      return { ...response, data: { ...response.data,
        materials: response.data.materials?.map(item => ({ ...item, plannedCost: undefined })),
      } };
    },
    async saveSheet(ctx: AccessContext, id: unknown, input: unknown) {
      const actor = write(ctx);
      const sheetId = idInput.parse(id);
      const sheet = sheetSchema.parse(input);
      const issue = materialError(sheet);
      if (issue) throw new OperationError('INVALID_INPUT', issue);
      if (sheet.materials?.length) {
        const { validateSheetMaterials } = await import('./engineering-materials');
        await validateSheetMaterials(ctx, sheet);
      }
      return repository.saveSheet(sheetId, sheet, actor);
    },
    async saveLossReason(ctx: AccessContext, id: unknown, input: unknown) {
      const actor = write(ctx); return repository.saveLossReason(idInput.parse(id), lossReasonSchema.parse(input), actor);
    },
    /**
     * Cria o login do funcionário pelo crachá e já o vincula, para ele agir no Kanban de OPs. Devolve o PIN
     * de primeiro acesso, que só aparece esta vez. Conta de crachá que já existia volta ao primeiro acesso.
     * O vínculo é condicional: se o funcionário mudou no meio, a conta criada é desativada e nada fica pela metade.
     */
    async createBadgeAccess(ctx: AccessContext, id: unknown) {
      const actor = write(ctx);
      const workerId = uuid.parse(id);
      const workers = (await repository.read()).data.workers;
      const worker = workers.find(w => w.id === workerId);
      if (!worker) throw new OperationError('NOT_FOUND', 'Funcionário não encontrado.', 404);
      if (!worker.active) throw new OperationError('WORKER_INACTIVE', 'Reative o funcionário antes de criar o acesso.', 409);
      if (worker.userId) throw new OperationError('ALREADY_LINKED', 'Este funcionário já tem um login vinculado.', 409);
      const badge = normalizeBadge(worker.badge);
      if (!badge) throw new OperationError('NO_BADGE', 'Cadastre um código de crachá válido (letras, números ou hífen) antes de criar o acesso.');
      const other = workers.find(w => w.id !== workerId && w.userId === badgeUserId(badge));
      if (other) throw new OperationError('LINKED_ELSEWHERE', `O login deste crachá já está vinculado a ${other.name}. Desvincule antes de criar o acesso.`, 409);
      let created: { userId: string; pin: string; adopted: boolean };
      try { created = await accounts.create(worker.name, badge, ctx.actor.userId); }
      catch (error) {
        throw new OperationError('BADGE_TAKEN', error instanceof AccessError ? error.message : 'Não foi possível criar o acesso.', 409);
      }
      try { await repository.linkWorkerUser(workerId, created.userId, badge, actor); }
      catch (error) {
        // O PIN nunca chegou ao administrador: a conta não pode ficar ativa sem vínculo.
        await accounts.deactivate(created.userId, ctx.actor.userId).catch(() => undefined);
        throw error;
      }
      return { data: { userId: created.userId, badge, pin: created.pin, adopted: created.adopted },
        source: 'postgres' as const, asOf: new Date().toISOString(), warnings: [], nextCursor: null };
    },
    /** Volta o login do crachá para o primeiro acesso com um PIN novo, que só aparece esta vez, e o reativa. */
    async resetBadgePassword(ctx: AccessContext, id: unknown) {
      write(ctx);
      const worker = await findWorker(uuid.parse(id));
      if (!worker.userId) throw new OperationError('NOT_LINKED', 'Este funcionário não tem login.', 409);
      if (!worker.active) throw new OperationError('WORKER_INACTIVE', 'Reative o funcionário antes de resetar a senha.', 409);
      let pin: string;
      try { ({ pin } = await accounts.reset(worker.userId, ctx.actor.userId)); }
      catch (error) {
        throw new OperationError('NOT_BADGE', error instanceof AccessError ? error.message : 'Não foi possível resetar a senha.', 409);
      }
      return { data: { pin }, source: 'postgres' as const, asOf: new Date().toISOString(), warnings: [], nextCursor: null };
    },
    /**
     * Troca o código do crachá de quem já tem login, levando o login junto com a mesma senha e o mesmo papel.
     * Serve para corrigir um código que o leitor emite diferente do cadastro sem refazer o acesso.
     */
    async changeBadgeLogin(ctx: AccessContext, id: unknown, input: unknown) {
      const actor = write(ctx);
      const workerId = uuid.parse(id);
      const { badge } = z.object({ badge: badgeSchema }).strict().parse(input);
      const workers = (await repository.read()).data.workers;
      const worker = workers.find(w => w.id === workerId);
      if (!worker) throw new OperationError('NOT_FOUND', 'Funcionário não encontrado.', 404);
      const oldBadge = normalizeBadge(worker.badge);
      if (!worker.userId || !oldBadge || worker.userId !== badgeUserId(oldBadge)) {
        throw new OperationError('NOT_BADGE', 'Este funcionário não entra pelo crachá. Troque o código direto no cadastro.', 409);
      }
      if (badge === oldBadge) throw new OperationError('SAME_BADGE', 'O crachá novo é igual ao atual.');
      const other = workers.find(w => w.id !== workerId && normalizeBadge(w.badge) === badge);
      if (other) throw new OperationError('DUPLICATE', `O crachá ${badge} já é de ${other.name}.`, 409);
      let moved: { userId: string };
      try { moved = await accounts.moveBadge(worker.userId, badge, ctx.actor.userId); }
      catch (error) {
        throw new OperationError('BADGE_TAKEN', error instanceof AccessError ? error.message : 'Não foi possível trocar o crachá.', 409);
      }
      try { await repository.changeWorkerBadge(workerId, worker.userId, moved.userId, badge, actor); }
      catch (error) {
        // O cadastro não acompanhou: o login volta para o crachá antigo, como estava.
        await accounts.undoMove(moved.userId, worker.userId, ctx.actor.userId).catch(() => undefined);
        throw error;
      }
      return { data: { userId: moved.userId, badge }, source: 'postgres' as const, asOf: new Date().toISOString(), warnings: [], nextCursor: null };
    },
  };
}

export const engineering = createEngineeringOperations(engineeringRepository);
