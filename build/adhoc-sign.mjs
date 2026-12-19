import { sign } from '@electron/osx-sign';
import { join } from 'node:path';

export default function signAdHoc(options) {
  const entitlements = join(import.meta.dirname, 'entitlements.mac.plist');
  return sign({
    ...options,
    identity: '-',
    identityValidation: false,
    optionsForFile: () => ({ entitlements, hardenedRuntime: true }),
  });
}
