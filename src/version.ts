/**
 * Name and version of the server, as it names itself to hosts and to the API.
 */

import { createRequire } from 'node:module';

const { version } = createRequire(import.meta.url)('../../package.json') as { version: string };

export const SERVER_NAME = 'firstreply-mcp';
export const SERVER_VERSION: string = version;
