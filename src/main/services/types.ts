import type { ActionMap } from '../../shared/actions';
import type { ApiClient } from '../../shared/client';
import type { Product } from '../../shared/types';
import type { R2S3Client } from '../s3';

export interface InternalToken {
  id: string;
  label: string;
  secret: string;
  writes: boolean;
  isDefault: boolean;
  allFeatures: boolean;
  products: Product[];
}

export interface InternalConnection {
  secret: string;
  accessKey: string;
  origin: string;
  resource: string;
  observe: string;
  schedule: string;
  writes: boolean;
}

export interface InternalAccount {
  id: string;
  label: string;
  accountID: string;
  proxy: string;
  tokens: InternalToken[];
  connections: Partial<Record<string, InternalConnection>>;
}

export interface ServiceContext {
  accounts(): InternalAccount[];
  appProxy(): string;
  selectedAccountId(): string | null;
  getApi(product?: Product, accountId?: string): ApiClient;
  getExternalApi?(kind: string, accountId?: string): ApiClient | null;
  getS3(accountId?: string): R2S3Client;
  fetchDoH(name: string, type: string, proxy?: string): Promise<Record<string, unknown>>;
  saveBinary(defaultName: string, data: Uint8Array): Promise<{ saved: boolean; filePath?: string }>;
  saveText(defaultName: string, content: string): Promise<{ saved: boolean; filePath?: string }>;
  verifyApi(product?: Product, accountId?: string): Promise<{ tokenId: string; status: string }>;
}

export type ServiceHandler = (ctx: ServiceContext, input: any) => Promise<unknown>;
