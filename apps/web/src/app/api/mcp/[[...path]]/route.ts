import { NextRequest } from 'next/server';
import CONSTANTS from '@/lib/constants';

export async function GET(req:NextRequest){
  const origin=process.env.MCP_ORIGIN;
  if(!origin||process.env.MCP_ENABLED!=='true') return new Response(null,{status:404});
  if(req.nextUrl.pathname!=='/api/mcp/authorize') return new Response(null,{status:405,headers:{allow:'POST'}});
  if(req.nextUrl.search.length>4096) return new Response(null,{status:400});
  const signedIn=req.cookies.has(CONSTANTS.sessionCookieName);
  const target=new URL(signedIn?'/dashboard/connections':'/login',origin);
  if(signedIn) target.search=req.nextUrl.search;
  else target.searchParams.set('agentRequest',req.nextUrl.search);
  return new Response(null,{status:302,headers:{location:target.href,'cache-control':'no-store','referrer-policy':'no-referrer'}});
}

export async function POST(req:NextRequest){
  const origin=process.env.MCP_ORIGIN;
  if(process.env.MCP_ENABLED!=='true'||!origin) return new Response(null,{status:404});
  const path=req.nextUrl.pathname;
  const headers=new Headers({'content-type':'application/json'});
  const fail=(status:number)=>Response.json({error:'invalid_request'},{status});
  try{
    const url=new URL(process.env.REVIEW_API_URL!);
    if(url.protocol!=='https:'||!process.env.BACKEND_API_KEY) return fail(503);
    headers.set('x-api-key',process.env.BACKEND_API_KEY);
    url.pathname=url.pathname.replace(/\/$/,'')+'/mcp-gateway';
    if(req.headers.has('origin')&&req.headers.get('origin')!==origin) return fail(403);
    const reader=req.body?.getReader();
    if(!reader) return fail(400);
    const chunks:Uint8Array[]=[];
    let size=0;
    while(true){
      const {done,value}=await reader.read();
      if(done) break;
      if((size+=value.length)>65536){await reader.cancel();return fail(413)}
      chunks.push(value);
    }
    const body=new TextDecoder('utf8',{fatal:true}).decode(Buffer.concat(chunks));
    let payload;
    const type=req.headers.get('content-type')?.split(';')[0];
    if(path==='/api/mcp'){
      const allowed=['authorization','accept','content-type','mcp-method','mcp-name','mcp-protocol-version'];
      payload={action:'rpc',body,headers:Object.fromEntries(Array.from(req.headers.entries()).filter(([key])=>allowed.includes(key)))};
    }else if(path==='/api/mcp/manage'){
      const session=req.cookies.get(CONSTANTS.sessionCookieName)?.value;
      if(!session||req.headers.get('origin')!==origin||type!=='application/json') return fail(403);
      headers.set('authorization','Bearer '+session);
      payload=JSON.parse(body);
      if(!['list','approve','narrow','revoke'].includes(payload.action)) return fail(400);
    }else if(['/api/mcp/token','/api/mcp/revoke'].includes(path)){
      if(type!=='application/x-www-form-urlencoded') return fail(415);
      const form=new URLSearchParams(body);
      if(new Set(form.keys()).size!==form.size) return fail(400);
      payload={action:path.endsWith('/token')?'token':'revokeToken',params:Object.fromEntries(form)};
    }else return fail(404);
    const result=await fetch(url,{method:'POST',headers,body:JSON.stringify(payload),cache:'no-store',redirect:'error',
      signal:AbortSignal.any([req.signal,AbortSignal.timeout(26000)])});
    const output=new Headers({'cache-control':'no-store','content-type':'application/json'});
    const challenge=result.headers.get('www-authenticate');
    if(challenge) output.set('www-authenticate',challenge);
    return new Response(result.body,{status:result.status,headers:output});
  }catch{return fail(503)}
}
