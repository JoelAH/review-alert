import mongoose from 'mongoose';
import { z } from 'zod';

import { authenticateSession } from '../../libs/security/auth';
import { createGatewayMcpAdapter } from '../../libs/mcp/transport';
import { authorize,limit,manage,grants,digest } from '../../libs/mcp/grants';
import { oauth,resource } from '../../libs/mcp/oauth';
import { register } from '../../libs/mcp/tools';
const {createMcpHandler,isLegacyRequest,McpServer,WebStandardStreamableHTTPServerTransport}=require('@modelcontextprotocol/server');

let indexes:Promise<unknown>|undefined;
async function ready(){
  if(!process.env.DB_URI) throw Error();
  if(mongoose.connection.readyState!==1){
    await mongoose.connect(process.env.DB_URI,{maxPoolSize:4,serverSelectionTimeoutMS:2500,
      connectTimeoutMS:2500,socketTimeoutMS:4000,waitQueueTimeoutMS:1500,retryWrites:false,retryReads:false});
    indexes=undefined;
  }
  const limits=mongoose.connection.collection('mcp_limits');
  indexes ??= Promise.all([
    limits.createIndex({key:1,minute:1},{unique:true}),
    limits.createIndex({expires:1},{expireAfterSeconds:0}),
    grants().createIndex({expires:1},{expireAfterSeconds:0}),
    ...['code','access','refresh'].map(key=>grants().createIndex({[key]:1},{unique:true,sparse:true})),
    grants().createIndex({uid:1}),grants().createIndex({spent:1})
  ]).catch(err=>{indexes=undefined; throw err});
  await indexes;
}
export async function serve(request:Request) {
  const token=request.headers.get('authorization')!.slice(7);
  let actor;
  try { actor=await authorize(token); } catch {
    return Response.json({error:'invalid_token'},{status:401,headers:{'www-authenticate':'Bearer resource_metadata="'+process.env.MCP_ORIGIN+'/.well-known/oauth-protected-resource/api/mcp"'}});
  }
  await limit('read:'+actor.uid,30);
  const legacy=await isLegacyRequest(request);
  const server=new McpServer({name:'AppReviewQuest',version:'1.0.0'},{
    supportedProtocolVersions:legacy?['2025-11-25','2025-06-18','2025-03-26']:['2026-07-28']
  });
  register(server,token,request.signal);
  if(legacy){
    const transport=new WebStandardStreamableHTTPServerTransport({sessionIdGenerator:undefined,enableJsonResponse:true});
    try {await server.connect(transport);return await transport.handleRequest(request)}
    finally {await server.close()}
  }
  const handler=createMcpHandler(()=>server,{legacy:'reject',responseMode:'json',maxSubscriptions:0});
  try {return await handler.fetch(request)} finally {await handler.close()}
}
const reply=(statusCode:number,data:unknown)=>({statusCode,headers:{'content-type':'application/json','cache-control':'no-store'},body:JSON.stringify(data)});
export async function main(event:any){
  if(process.env.MCP_ENABLED!=='true') return reply(404,{});
  try{
    const endpoint=resource();
    const input=JSON.parse(event.body);
    await ready();
    await limit('gateway',120);
    if(input.action==='rpc'){
      return createGatewayMcpAdapter({enabled:true,endpoint,resourceMetadataUrl:process.env.MCP_ORIGIN+'/.well-known/oauth-protected-resource/api/mcp',serveAuthorized:serve})
        ({httpMethod:'POST',path:'/api/mcp',headers:input.headers,body:input.body});
    }
    if(input.action==='token'||input.action==='revokeToken'){
      const params=z.record(z.string(),z.string().max(4096)).parse(input.params);
      if(input.action==='token') return reply(200,await oauth(params));
      const key=digest(params.token);
      await grants().updateOne({$or:[{access:key},{refresh:key}]},{$set:{revoked:true}});
      return reply(200,{});
    }
    const uid=await authenticateSession(event.headers);
    await limit('manage:'+uid,20);
    if(input.action==='approve') return reply(200,await oauth(z.record(z.string(),z.string().max(4096)).parse(input.params),{uid,apps:input.apps}));
    return reply(200,await manage(uid,input));
  }catch{return reply(400,{error:'invalid_request'})}
}
