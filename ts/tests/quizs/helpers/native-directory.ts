import {fileURLToPath} from 'node:url';
export const nativeDirectory=fileURLToPath(new URL('../../../../dist/'+(process.env.QUIZS_QUALIFY_STANDALONE==='1'?'standalone/':'native/'),import.meta.url));
