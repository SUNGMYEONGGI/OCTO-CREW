import type { Broadcast, State } from '../src/shared/types';

export function snapshot(state: State): Broadcast {
  return {
    ...state, routineInfo: {}, mcpStatus: {}, models: [], appUpdate: null,
    runtime: { pending: [], running: [], active: {}, started: {}, history: [] },
    secretNames: [], legacySecrets: null, oauthConnected: [], hasGoogleClient: false,
    providerKeys: [], claude: null, chatgpt: null, oauthRedirect: '', oauthRelay: '',
  };
}
