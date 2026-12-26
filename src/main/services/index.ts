import { DeckError } from '../../shared/client';
import type { ActionMap } from '../../shared/actions';
import { getOverview, dnsHandlers, zoneHandlers } from './zones';
import { resourceHandlers } from './resources';
import { pagesHandlers, tunnelHandlers, workerHandlers } from './workers';
import { aiHandlers, emailHandlers, s3Handlers, tokenHandlers } from './extras';
import type { ServiceContext, ServiceHandler } from './types';

const handlers: Record<string, ServiceHandler> = {
  'overview:get': (ctx, input) => getOverview(ctx, input),

  'zone:list': zoneHandlers.list,
  'zone:create': zoneHandlers.create,
  'zone:update': zoneHandlers.update,
  'zone:delete': zoneHandlers.delete,
  'zone:ssl': zoneHandlers.ssl,
  'zone:setSsl': zoneHandlers.setSsl,

  'dns:list': dnsHandlers.list,
  'dns:search': dnsHandlers.search,
  'dns:save': dnsHandlers.save,
  'dns:delete': dnsHandlers.delete,
  'dns:bulkProxy': dnsHandlers.bulkProxy,
  'dns:import': dnsHandlers.importBind,
  'dns:export': dnsHandlers.exportBind,
  'dns:publicCheck': dnsHandlers.publicCheck,

  'resource:list': resourceHandlers.list,
  'resource:save': resourceHandlers.save,
  'resource:delete': resourceHandlers.delete,

  'worker:code': workerHandlers.code,
  'worker:upload': workerHandlers.upload,
  'worker:controls': workerHandlers.controls,
  'worker:setSchedules': workerHandlers.setSchedules,
  'worker:setSubdomain': workerHandlers.setSubdomain,
  'worker:traffic': workerHandlers.traffic,

  'pages:patch': pagesHandlers.patch,
  'pages:deploy': pagesHandlers.deploy,
  'pages:deploymentAction': pagesHandlers.deploymentAction,
  'pages:logs': pagesHandlers.logs,
  'pages:purgeCache': pagesHandlers.purgeCache,

  'tunnel:token': tunnelHandlers.token,
  'tunnel:config': tunnelHandlers.config,
  'tunnel:saveConfig': tunnelHandlers.saveConfig,
  'tunnel:connections': tunnelHandlers.connections,

  'email:overview': emailHandlers.overview,
  'email:saveRule': emailHandlers.saveRule,

  's3:list': s3Handlers.list,
  's3:upload': s3Handlers.upload,
  's3:download': s3Handlers.download,
  's3:delete': s3Handlers.delete,
  's3:presign': s3Handlers.presign,

  'ai:models': aiHandlers.models,
  'ai:run': aiHandlers.run,

  'token:permissionGroups': tokenHandlers.permissionGroups,
  'token:list': tokenHandlers.list,
  'token:save': tokenHandlers.save,
  'token:delete': tokenHandlers.delete,
  'token:roll': tokenHandlers.roll,
};

export async function handleServiceAction(action: keyof ActionMap, input: unknown, ctx: ServiceContext): Promise<unknown> {
  const handler = handlers[action];
  if (!handler) throw new DeckError(`不支持的服务操作 / Unsupported service action: ${String(action)}`);
  return handler(ctx, input);
}
