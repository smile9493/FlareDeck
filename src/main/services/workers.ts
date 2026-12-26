import { DeckError } from '../../shared/client';
import { scheduleBody, trafficBody } from '../../shared/tokenRules';
import type { Row } from '../../shared/types';
import {
  assertWrites, asRow, buildMultipart, decodeJson, extractWorkerCode, isObj, matchesSubset, seg, toRows, unwrapResult,
} from './helpers';
import type { ServiceContext } from './types';

function workerBases(api: { root: string }, name: unknown) {
  const s = seg(name);
  return {
    script: `${api.root}/workers/scripts/${s}`,
    worker: `${api.root}/workers/workers/${s}`,
  };
}

function versionArray(value: unknown): Row[] {
  if (Array.isArray(value)) return toRows(value);
  if (isObj(value)) {
    if (Array.isArray(value.versions)) return toRows(value.versions);
    if (Array.isArray(value.items)) return toRows(value.items);
  }
  return [];
}

function latestDeploymentRow(value: unknown): Row | null {
  if (isObj(value) && Array.isArray(value.deployments)) return value.deployments.find(isObj) ?? null;
  if (Array.isArray(value)) return value.find(isObj) ?? null;
  if (isObj(value) && Array.isArray(value.versions)) return value;
  return null;
}

function allocations(row: Row | null): Record<string, number> | null {
  if (!row || !Array.isArray(row.versions)) return null;
  const out: Record<string, number> = {};
  for (const v of row.versions) {
    if (!isObj(v) || !v.version_id) return null;
    out[String(v.version_id)] = Number(v.percentage);
  }
  return out;
}

function validModuleName(value: unknown): string {
  const s = typeof value === 'string' && value.trim() ? value.trim() : 'index.js';
  if (s.startsWith('/') || s.includes('..') || /[\r\n"\\]/.test(s)) {
    throw new DeckError('无效的主模块文件名 / Invalid main module filename');
  }
  return s;
}

export const workerHandlers = {
  async code(ctx: ServiceContext, input: any) {
    const api = ctx.getApi('workers');
    const { script } = workerBases(api, input.name);
    let bytes: Uint8Array;
    try {
      bytes = await api.request('GET', script + '/content/v2');
    } catch {
      bytes = await api.request('GET', script + '/content');
    }
    return { code: extractWorkerCode(new TextDecoder().decode(bytes)) };
  },

  async upload(ctx: ServiceContext, input: any) {
    const api = ctx.getApi('workers');
    assertWrites(api);
    const { script } = workerBases(api, input.name);
    const mainModule = validModuleName(input.mainModule);
    const metadata: Row = { main_module: mainModule };
    if (input.compatibilityDate) metadata.compatibility_date = String(input.compatibilityDate);
    if (Array.isArray(input.compatibilityFlags) && input.compatibilityFlags.length) {
      metadata.compatibility_flags = input.compatibilityFlags.map(String);
    }
    const multipart = buildMultipart([
      { name: 'metadata', contentType: 'application/json', body: JSON.stringify(metadata) },
      { name: mainModule, filename: mainModule, contentType: 'application/javascript+module', body: String(input.code ?? '') },
    ]);
    const raw = await api.request('PUT', script, { rawBody: multipart.bytes, contentType: multipart.contentType });
    return asRow(unwrapResult(decodeJson(raw)));
  },

  async controls(ctx: ServiceContext, input: any) {
    const api = ctx.getApi('workers');
    const { script, worker } = workerBases(api, input.name);
    const [schedulesRes, subdomainRes, settingsRes, deploymentsRes, versionsRes] = await Promise.all([
      api.json('GET', script + '/schedules').catch(() => ({ schedules: [] })),
      api.json('GET', script + '/subdomain').catch(() => ({})),
      api.json('GET', script + '/script-settings').catch(() => ({})),
      api.json('GET', script + '/deployments').catch(() => ({ deployments: [] })),
      api.json('GET', worker + '/versions', undefined, { per_page: '20' })
        .then(versionArray)
        .catch(() => api.json('GET', script + '/versions').then(versionArray).catch(() => [] as Row[])),
    ]);
    const schedules = isObj(schedulesRes) && Array.isArray(schedulesRes.schedules) ? schedulesRes.schedules : toRows(schedulesRes);
    const deployments: Row = isObj(deploymentsRes) ? deploymentsRes : { deployments: toRows(deploymentsRes) };
    return {
      schedules,
      subdomain: asRow(subdomainRes),
      settings: asRow(settingsRes),
      deployments,
      versions: Array.isArray(versionsRes) ? versionsRes : [],
    };
  },

  async setSchedules(ctx: ServiceContext, input: any) {
    const api = ctx.getApi('workers');
    assertWrites(api);
    const body = scheduleBody(Array.isArray(input.crons) ? input.crons : []);
    const { script } = workerBases(api, input.name);
    await api.json('PUT', script + '/schedules', body);
    const after = await api.json('GET', script + '/schedules');
    const rows = isObj(after) && Array.isArray(after.schedules) ? after.schedules : toRows(after);
    const actual = rows.map((r) => String(r?.cron ?? '')).sort();
    const expected = body.map((b) => b.cron).sort();
    if (JSON.stringify(actual) !== JSON.stringify(expected)) {
      throw new DeckError('请求已提交，回读结果尚未一致，请刷新后核对 (Schedules readback mismatch)');
    }
    return true;
  },

  async setSubdomain(ctx: ServiceContext, input: any) {
    const api = ctx.getApi('workers');
    assertWrites(api);
    const { script } = workerBases(api, input.name);
    const res = await api.json('POST', script + '/subdomain', { enabled: Boolean(input.enabled) });
    return asRow(res);
  },

  async traffic(ctx: ServiceContext, input: any) {
    const api = ctx.getApi('workers');
    assertWrites(api);
    const body = trafficBody(input.first, input.second, input.percentage, input.message ?? '');
    const { script } = workerBases(api, input.name);
    await api.json('GET', script + '/deployments');
    await api.json('POST', script + '/deployments', body);
    const after = await api.json('GET', script + '/deployments');
    const latest = latestDeploymentRow(after);
    const got = allocations(latest);
    const want = allocations(body);
    if (!got || !want || JSON.stringify(got) !== JSON.stringify(want) ||
      (isObj(latest) && latest.strategy !== undefined && latest.strategy !== body.strategy)) {
      throw new DeckError('部署已提交，回读结果尚未一致，请刷新后核对 (Deployment readback mismatch)');
    }
    return true;
  },
};

function projectBase(api: { root: string }, name: unknown): string {
  return `${api.root}/pages/projects/${seg(name)}`;
}

export const pagesHandlers = {
  async patch(ctx: ServiceContext, input: any) {
    const api = ctx.getApi('pages');
    assertWrites(api);
    const project = projectBase(api, input.name);
    if (isObj(input.expected)) {
      const current = await api.json('GET', project);
      for (const key of ['production_branch', 'source', 'deployment_configs']) {
        if (input.expected[key] !== undefined && JSON.stringify(current?.[key] ?? null) !== JSON.stringify(input.expected[key])) {
          throw DeckError.conflict();
        }
      }
    }
    const patched = await api.json('PATCH', project, input.body ?? {});
    try {
      const updated = await api.json('GET', project);
      if (isObj(updated) && matchesSubset(input.body ?? {}, updated)) return updated;
    } catch {
      // Fall through to PATCH response below.
    }
    return isObj(patched) ? patched : asRow({});
  },

  async deploy(ctx: ServiceContext, input: any) {
    const api = ctx.getApi('pages');
    assertWrites(api);
    const project = projectBase(api, input.name);
    const branch = typeof input.branch === 'string' ? input.branch.trim() : '';
    if (!branch || /[\r\n]/.test(branch)) throw new DeckError('请填写有效 Git 分支 / Enter a valid Git branch');
    const current = await api.json('GET', project);
    const sourceType = isObj(current?.source) ? String(current.source.type ?? '') : '';
    if (sourceType !== 'github' && sourceType !== 'gitlab') throw new DeckError('此项目未连接 Git 仓库');
    const multipart = buildMultipart([{ name: 'branch', contentType: 'text/plain', body: branch }]);
    const raw = await api.request('POST', project + '/deployments', { rawBody: multipart.bytes, contentType: multipart.contentType });
    const value = unwrapResult(decodeJson(raw));
    const id = isObj(value) ? String(value.id ?? '') : '';
    if (!id) throw DeckError.unexpected();
    const saved = await api.json('GET', project + '/deployments/' + seg(id));
    if (isObj(saved) && saved.id !== undefined && String(saved.id) !== id) throw DeckError.unexpected();
    return isObj(saved) ? saved : asRow(value);
  },

  async deploymentAction(ctx: ServiceContext, input: any) {
    const api = ctx.getApi('pages');
    assertWrites(api);
    if (input.action !== 'retry' && input.action !== 'rollback') {
      throw new DeckError('不支持的部署操作 / Unsupported deployment action');
    }
    const path = `${projectBase(api, input.name)}/deployments/${seg(input.deploymentId)}/${input.action}`;
    return asRow(await api.json('POST', path, {}));
  },

  async logs(ctx: ServiceContext, input: any) {
    const api = ctx.getApi('pages');
    const path = `${projectBase(api, input.name)}/deployments/${seg(input.deploymentId)}/history/logs`;
    const parsed = decodeJson(await api.request('GET', path));
    if (isObj(parsed) && Array.isArray(parsed.data)) return parsed;
    const inner = unwrapResult(parsed);
    if (isObj(inner)) return inner;
    return asRow(parsed);
  },

  async purgeCache(ctx: ServiceContext, input: any) {
    const api = ctx.getApi('pages');
    assertWrites(api);
    await api.request('POST', projectBase(api, input.name) + '/purge_build_cache');
    return true;
  },
};

export const tunnelHandlers = {
  async token(ctx: ServiceContext, input: any) {
    const api = ctx.getApi('tunnel');
    const base = `${api.root}/cfd_tunnel/${seg(input.id)}`;
    const res = await api.json('GET', base + '/token');
    const token = typeof res === 'string' ? res : isObj(res) ? String(res.token ?? '') : '';
    if (!token) throw DeckError.unexpected();
    return { token };
  },

  async config(ctx: ServiceContext, input: any) {
    const api = ctx.getApi('tunnel');
    const base = `${api.root}/cfd_tunnel/${seg(input.id)}`;
    return asRow(await api.json('GET', base + '/configurations'));
  },

  async saveConfig(ctx: ServiceContext, input: any) {
    const api = ctx.getApi('tunnel');
    assertWrites(api);
    const base = `${api.root}/cfd_tunnel/${seg(input.id)}`;
    if (isObj(input.expected)) {
      const current = await api.json('GET', base + '/configurations');
      const expectedConfig = input.expected.config ?? input.expected;
      if (!isObj(current) || !matchesSubset(expectedConfig, current.config ?? current)) throw DeckError.conflict();
    }
    await api.json('PUT', base + '/configurations', { config: input.config ?? {} });
    return asRow(await api.json('GET', base + '/configurations'));
  },

  async connections(ctx: ServiceContext, input: any) {
    const api = ctx.getApi('tunnel');
    const base = `${api.root}/cfd_tunnel/${seg(input.id)}`;
    const res = await api.json('GET', base + '/connections');
    if (Array.isArray(res)) return { connections: res };
    return asRow(res);
  },
};
