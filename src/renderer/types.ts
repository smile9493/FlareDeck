import type { WorkspaceView, Zone } from '../shared/types';

export type PageId = 'overview' | 'zones' | 'workers' | 'pages' | 'tunnel' | 'r2' | 'email' | 'ai' | 'tokens' | 'settings';

export interface NavTarget {
  zone?: Zone;
  dnsQuery?: string;
  zoneId?: string;
  openAddAccount?: boolean;
}

export interface AppPageProps {
  workspace: WorkspaceView;
  onWorkspace: (ws: WorkspaceView) => void;
  navigate: (page: PageId, target?: NavTarget) => void;
  openAddAccount: () => void;
}
