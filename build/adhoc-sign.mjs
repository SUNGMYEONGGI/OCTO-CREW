import { sign } from '@electron/osx-sign';
import { join } from 'node:path';

export default function signAdHoc(options) {
  return sign({
    ...options,
    identity: '-',
    identityValidation: false,
    optionsForFile: file => ({
      entitlements: join(import.meta.dirname, file === options.app ? 'entitlements.mac.plist' : 'entitlements.mac.inherit.plist'),
      hardenedRuntime: true,
    }),
  });
}
