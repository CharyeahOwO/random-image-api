import { handleHealthRequest } from './api/[[default]].js';

export default async function onRequest(context) {
  try {
    return await handleHealthRequest(context);
  } catch (error) {
    return new Response(JSON.stringify({ error: error.message || 'Internal Server Error' }, null, 2), {
      status: error.status || 500,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Access-Control-Allow-Origin': '*',
        'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate'
      }
    });
  }
}
