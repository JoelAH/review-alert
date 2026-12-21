/** @jest-environment node */
import {NextRequest} from 'next/server';
import {GET,POST} from '../route';
import CONSTANTS from '@/lib/constants';
const origin='https://arq.invalid';
const original=process.env;
const fetchBefore=global.fetch;
beforeEach(()=>{
  process.env={...original,MCP_ENABLED:'true',MCP_ORIGIN:origin,REVIEW_API_URL:'https://backend.invalid/dev',BACKEND_API_KEY:'gateway'};
  global.fetch=jest.fn(async()=>Response.json({ok:true}));
});
afterEach(()=>{process.env=original;global.fetch=fetchBefore});
function request(path:string,source=origin){
  return new NextRequest(origin+'/api/mcp'+path,{method:'POST',headers:{
    'content-type':'application/json',cookie:CONSTANTS.sessionCookieName+'=session',authorization:'Bearer agent',origin:source
  },body:JSON.stringify({action:'list'})});
}
test('agent requests never forward the browser cookie',async()=>{
  expect((await POST(request(''))).status).toBe(200);
  const init=(global.fetch as jest.Mock).mock.calls[0][1];
  expect(init.body).not.toContain('session');
  expect(init.headers.get('authorization')).toBeNull();
  expect(JSON.parse(init.body).headers.authorization).toBe('Bearer agent');
});
test('management requires the same origin and uses the session instead of an agent credential',async()=>{
  expect((await POST(request('/manage','https://other.invalid'))).status).toBe(403);
  expect(global.fetch).not.toHaveBeenCalled();
  expect((await POST(request('/manage'))).status).toBe(200);
  expect((global.fetch as jest.Mock).mock.calls[0][1].headers.get('authorization')).toBe('Bearer session');
});
test('OAuth starts at the application login, never redirects directly to caller input',async()=>{
  const result=await GET(new NextRequest(origin+'/api/mcp/authorize?redirect_uri=https://other.invalid'));
  expect(new URL(result.headers.get('location')!).pathname).toBe('/login');
  process.env.MCP_ENABLED='false';
  expect((await POST(request(''))).status).toBe(404);
});
